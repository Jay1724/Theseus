import ts from "typescript";
import { redactSecrets } from "@theseus/domain";
import type { ModelCallRecord, ModelGateway, TaskTemplate } from "@theseus/model-providers";
import { UNTRUSTED_PREAMBLE } from "@theseus/model-providers";
import { isValidTsType, jsDocTypeToTs } from "./jsdoc";

/**
 * Transformation pack javascript-to-typescript@0.1.0 (ADR 0010).
 * Every recipe is deterministic, conservative and individually reported.
 * Anything outside a recipe's safety condition becomes a manual item.
 */
export const PACK = {
  id: "javascript-to-typescript",
  version: "0.1.0",
  source: { language: "javascript", constraint: "ES5–ES2022, CommonJS or browser script" },
  target: { language: "typescript", constraint: ">=5.9, module commonjs" },
  recipes: [
    { id: "rename-to-ts", version: "1" },
    { id: "cjs-require-to-import", version: "1" },
    { id: "cjs-require-destructure", version: "1" },
    { id: "cjs-export-assign", version: "1" },
    { id: "cjs-named-exports", version: "1" },
    { id: "var-to-const-let", version: "1" },
    { id: "jsdoc-to-annotations", version: "1" },
    { id: "ai-parameter-types", version: "1" },
  ],
  limitations: [
    "ES module conversion is not attempted; CommonJS semantics are kept with import = require / export =.",
    "Global browser scripts are not converted; they need the legacy-web-to-react pack (not yet built).",
    "JSX files are out of scope for this pack.",
    "for (var …) loops are left untouched because block scoping changes closure behaviour.",
    "Dependencies are not installed during verification; external packages are typed as any and reported.",
  ],
} as const;

export interface RecipeApplication {
  id: string;
  version: string;
  count: number;
  lines: number[];
}
export interface ManualItem {
  line: number;
  recipe: string;
  reason: string;
}
export interface AiSuggestion {
  function: string;
  parameter: string;
  type: string;
  confidence: "high" | "medium" | "low";
  rationale: string;
  applied: boolean;
  line: number;
}
export interface FileTransform {
  path: string;
  newPath: string;
  status: "transformed" | "unsupported" | "failed";
  reason?: string;
  before: string;
  after: string;
  recipes: RecipeApplication[];
  manual: ManualItem[];
  ai: {
    status: "NOT_RUN" | "PASSED" | "FAILED" | "NOT_APPLICABLE";
    reason: string;
    suggestions: AiSuggestion[];
    calls: ModelCallRecord[];
  };
  untypedParameters: number;
}

interface Edit {
  start: number;
  end: number;
  text: string;
}

const recipeVersion = (id: string) => PACK.recipes.find((r) => r.id === id)!.version;

export function targetPath(path: string): string {
  if (path.endsWith(".cjs")) return path.slice(0, -4) + ".cts";
  if (path.endsWith(".mjs")) return path.slice(0, -4) + ".mts";
  return path.replace(/\.js$/, ".ts");
}

function isFunctionLike(
  n: ts.Node,
): n is ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration {
  return (
    ts.isFunctionDeclaration(n) ||
    ts.isFunctionExpression(n) ||
    ts.isArrowFunction(n) ||
    ts.isMethodDeclaration(n)
  );
}

function requireSpec(node: ts.Expression | undefined): string | undefined {
  if (
    node &&
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "require" &&
    node.arguments.length === 1 &&
    ts.isStringLiteral(node.arguments[0]!)
  )
    return (node.arguments[0] as ts.StringLiteral).text;
  return undefined;
}

function isNameReference(id: ts.Identifier): boolean {
  const p = id.parent;
  if (ts.isPropertyAccessExpression(p) && p.name === id) return false;
  if (
    (ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p)) &&
    p.name === id
  )
    return false;
  if (ts.isBindingElement(p) && p.propertyName === id) return false;
  return true;
}

function isWriteTarget(id: ts.Identifier): boolean {
  let child: ts.Node = id;
  let p: ts.Node = id.parent;
  // Climb through destructuring patterns on the left of an assignment.
  while (
    ts.isArrayLiteralExpression(p) ||
    ts.isObjectLiteralExpression(p) ||
    ts.isShorthandPropertyAssignment(p) ||
    ts.isPropertyAssignment(p) ||
    ts.isSpreadElement(p) ||
    ts.isParenthesizedExpression(p)
  ) {
    child = p;
    p = p.parent;
  }
  if (ts.isBinaryExpression(p) && p.left === child) {
    const k = p.operatorToken.kind;
    return k >= ts.SyntaxKind.FirstAssignment && k <= ts.SyntaxKind.LastAssignment;
  }
  if (
    (ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) &&
    (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken)
  )
    return true;
  if ((ts.isForInStatement(p) || ts.isForOfStatement(p)) && p.initializer === child) return true;
  return false;
}

function identifiersNamed(scope: ts.Node, name: string): ts.Identifier[] {
  const out: ts.Identifier[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isIdentifier(n) && n.text === name) out.push(n);
    ts.forEachChild(n, visit);
  };
  visit(scope);
  return out;
}

function safeIdent(base: string, taken: Set<string>): string {
  let name = base
    .replace(/^.*\//, "")
    .replace(/\.[^.]+$/, "")
    .replace(/[^A-Za-z0-9_$]+(.)?/g, (_m, c: string | undefined) => (c ? c.toUpperCase() : ""));
  if (!/^[A-Za-z_$]/.test(name)) name = `m${name}`;
  name = `${name}Module`;
  let n = name;
  let i = 2;
  while (taken.has(n)) n = `${name}${i++}`;
  taken.add(n);
  return n;
}

const PARAM_TYPES_TEMPLATE: TaskTemplate<{
  suggestions: Omit<AiSuggestion, "applied" | "line">[];
}> = {
  id: "js-to-ts.parameter-types",
  version: "1.0.0",
  system:
    "You are a TypeScript migration assistant inside a governed modernisation platform. You only suggest parameter types. You never change behaviour. If unsure, say confidence low.",
  render: ({ instructions, data }) =>
    `${UNTRUSTED_PREAMBLE}\n\nINSTRUCTIONS:\n${instructions}\n\nDATA:\n<<<SOURCE\n${data}\nSOURCE>>>`,
  validate(o): o is { suggestions: Omit<AiSuggestion, "applied" | "line">[] } {
    const v = o as { suggestions?: unknown };
    return (
      !!v &&
      Array.isArray(v.suggestions) &&
      v.suggestions.every(
        (s: Record<string, unknown>) =>
          typeof s.function === "string" &&
          typeof s.parameter === "string" &&
          typeof s.type === "string" &&
          ["high", "medium", "low"].includes(s.confidence as string) &&
          typeof s.rationale === "string",
      )
    );
  },
};

interface Untyped {
  fn: string;
  param: ts.ParameterDeclaration;
  fnNode: ts.FunctionLikeDeclaration;
}

/** Plan-time analysis: what would change, what needs a human. No model calls. */
export function analyse(path: string, text: string): FileTransform {
  return run(path, text, null) as FileTransform;
}

export async function transform(
  path: string,
  text: string,
  gateway: ModelGateway | null,
): Promise<FileTransform> {
  return run(path, text, gateway);
}

function run(
  path: string,
  text: string,
  gateway: ModelGateway | null,
): FileTransform | Promise<FileTransform> {
  const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const lineOf = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  const result: FileTransform = {
    path,
    newPath: targetPath(path),
    status: "transformed",
    before: text,
    after: text,
    recipes: [],
    manual: [],
    ai: { status: "NOT_RUN", reason: "", suggestions: [], calls: [] },
    untypedParameters: 0,
  };
  const unsupported = (reason: string): FileTransform => ({
    ...result,
    status: "unsupported",
    reason,
    after: text,
    newPath: path,
  });

  if (!/\.(c|m)?js$/.test(path)) return unsupported("Not a JavaScript module (.js, .cjs, .mjs)");
  const parseErrors =
    (sf as unknown as { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics ?? [];
  if (parseErrors.length)
    return unsupported(
      `Syntax error on line ${lineOf(parseErrors[0]!.start ?? 0)}; source must parse before transformation`,
    );

  const edits: Edit[] = [];
  const applied = new Map<string, number[]>();
  const mark = (id: string, line: number) => applied.set(id, [...(applied.get(id) ?? []), line]);
  const manual = (line: number, recipe: string, reason: string) =>
    result.manual.push({ line, recipe, reason });
  const taken = new Set<string>();
  const collectNames = (n: ts.Node) => {
    if (ts.isIdentifier(n)) taken.add(n.text);
    ts.forEachChild(n, collectNames);
  };
  collectNames(sf);

  // ---------------- CommonJS module shape ----------------
  let hasCjs = false;
  let exportAssign: ts.ExpressionStatement | undefined;
  const named = new Map<string, ts.ExpressionStatement[]>();
  const consumed = new Set<ts.Node>();

  for (const st of sf.statements) {
    if (ts.isVariableStatement(st)) {
      const decls = st.declarationList.declarations;
      const spec = decls.length === 1 ? requireSpec(decls[0]!.initializer) : undefined;
      if (spec !== undefined) {
        hasCjs = true;
        const d = decls[0]!;
        const req = d.initializer!;
        consumed.add(req);
        if (ts.isIdentifier(d.name)) {
          const writes = identifiersNamed(sf, d.name.text).some((i) => isWriteTarget(i));
          if (writes) {
            manual(
              lineOf(st.getStart(sf)),
              "cjs-require-to-import",
              `"${d.name.text}" is reassigned; import bindings are read-only`,
            );
            consumed.delete(req);
            continue;
          }
          edits.push({
            start: st.getStart(sf),
            end: st.end,
            text: `import ${d.name.text} = require(${JSON.stringify(spec)});`,
          });
          mark("cjs-require-to-import", lineOf(st.getStart(sf)));
        } else if (
          ts.isObjectBindingPattern(d.name) &&
          d.name.elements.every((e) => !e.initializer && !e.dotDotDotToken)
        ) {
          const mod = safeIdent(spec, taken);
          const kw = (st.declarationList.flags & ts.NodeFlags.Const) !== 0 ? "const" : "let";
          edits.push({
            start: st.getStart(sf),
            end: st.end,
            text: `import ${mod} = require(${JSON.stringify(spec)});\n${kw} ${d.name.getText(sf)} = ${mod};`,
          });
          mark("cjs-require-destructure", lineOf(st.getStart(sf)));
        } else {
          manual(
            lineOf(st.getStart(sf)),
            "cjs-require-destructure",
            "Destructuring with defaults or rest is not converted",
          );
          consumed.delete(req);
        }
      }
    } else if (
      ts.isExpressionStatement(st) &&
      ts.isBinaryExpression(st.expression) &&
      st.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ) {
      const left = st.expression.left.getText(sf);
      if (left === "module.exports") {
        hasCjs = true;
        exportAssign = st;
      } else {
        const m = left.match(/^(?:module\.)?exports\.([A-Za-z_$][\w$]*)$/);
        if (m) {
          hasCjs = true;
          named.set(m[1]!, [...(named.get(m[1]!) ?? []), st]);
        }
      }
    }
  }

  if (exportAssign && named.size) {
    return unsupported(
      "Mixes module.exports = … with named exports; needs a human decision on the module's public shape",
    );
  }
  if (exportAssign) {
    consumed.add(exportAssign.expression);
    const right = (exportAssign.expression as ts.BinaryExpression).right;
    edits.push({ start: exportAssign.getStart(sf), end: right.getStart(sf), text: "export = " });
    mark("cjs-export-assign", lineOf(exportAssign.getStart(sf)));
  }

  // Top-level declarations, used to check named-export collisions.
  const topDecl = new Map<string, ts.Node>();
  for (const st of sf.statements) {
    if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name)
      topDecl.set(st.name.text, st);
    if (ts.isVariableStatement(st))
      for (const d of st.declarationList.declarations)
        if (ts.isIdentifier(d.name)) topDecl.set(d.name.text, d);
  }
  const exportsRefs: ts.PropertyAccessExpression[] = [];
  const findRefs = (n: ts.Node) => {
    if (ts.isPropertyAccessExpression(n) && /^(?:module\.)?exports\.[\w$]+$/.test(n.getText(sf)))
      exportsRefs.push(n);
    ts.forEachChild(n, findRefs);
  };
  findRefs(sf);

  const unsafeNamed: string[] = [];
  for (const [name, stmts] of named) {
    const st = stmts[0]!;
    const bin = st.expression as ts.BinaryExpression;
    const line = lineOf(st.getStart(sf));
    const otherRefs = exportsRefs.filter(
      (r) =>
        r.name.text === name &&
        !stmts.some((s) => (s.expression as ts.BinaryExpression).left === r),
    );
    if (stmts.length > 1)
      unsafeNamed.push(`exports.${name} is assigned ${stmts.length} times (line ${line})`);
    else if (otherRefs.length)
      unsafeNamed.push(
        `exports.${name} is read inside the module (line ${lineOf(otherRefs[0]!.getStart(sf))})`,
      );
    else if (
      [
        "default",
        "await",
        "yield",
        "let",
        "static",
        "implements",
        "interface",
        "package",
        "private",
        "protected",
        "public",
      ].includes(name)
    )
      unsafeNamed.push(`exports.${name} is a reserved name in modules`);
    else if (ts.isIdentifier(bin.right)) {
      const target = bin.right.text;
      const decl = topDecl.get(target);
      const stable =
        decl &&
        (ts.isFunctionDeclaration(decl) ||
          ts.isClassDeclaration(decl) ||
          !identifiersNamed(sf, target).some((i) => isWriteTarget(i)));
      if (!stable)
        unsafeNamed.push(
          `exports.${name} = ${target}: "${target}" is not a stable top-level binding (line ${line})`,
        );
      else {
        consumed.add(bin);
        edits.push({
          start: st.getStart(sf),
          end: st.end,
          text: target === name ? `export { ${name} };` : `export { ${target} as ${name} };`,
        });
        mark("cjs-named-exports", line);
      }
    } else if (topDecl.has(name))
      unsafeNamed.push(
        `exports.${name} collides with a top-level declaration named ${name} (line ${line})`,
      );
    else {
      consumed.add(bin);
      edits.push({
        start: st.getStart(sf),
        end: bin.right.getStart(sf),
        text: `export const ${name} = `,
      });
      mark("cjs-named-exports", line);
    }
  }
  if (unsafeNamed.length)
    return unsupported(`Named exports need review: ${unsafeNamed.join("; ")}`);

  // Remaining CommonJS globals the recipes did not consume make the module shape ambiguous.
  const leftovers: string[] = [];
  const scanLeft = (n: ts.Node) => {
    if (consumed.has(n)) return;
    if (ts.isIdentifier(n) && (n.text === "module" || n.text === "exports") && isNameReference(n))
      leftovers.push(`${n.text} on line ${lineOf(n.getStart(sf))}`);
    if (ts.isIdentifier(n) && n.text === "require" && isNameReference(n)) {
      const call = n.parent;
      if (ts.isCallExpression(call) && requireSpec(call)) {
        hasCjs = true;
        manual(
          lineOf(n.getStart(sf)),
          "cjs-require-to-import",
          "require() inside a function or expression is kept as is (lazy load); typed as any",
        );
      } else leftovers.push(`dynamic require on line ${lineOf(n.getStart(sf))}`);
    }
    ts.forEachChild(n, scanLeft);
  };
  scanLeft(sf);
  if (leftovers.length)
    return unsupported(
      `CommonJS usage outside the pack's recipes: ${leftovers.slice(0, 3).join(", ")}`,
    );
  if (!hasCjs)
    return unsupported(
      "Global browser script (no require/exports). Converting it to a module changes global visibility; route to the legacy-web-to-react pack",
    );

  // ---------------- var → const / let ----------------
  const visitVars = (n: ts.Node) => {
    if (ts.isVariableStatement(n) && (n.declarationList.flags & ts.NodeFlags.BlockScoped) === 0) {
      const scope = n.parent;
      const isScopeBody =
        ts.isSourceFile(scope) || (ts.isBlock(scope) && isFunctionLike(scope.parent));
      const decls = n.declarationList.declarations;
      const already = edits.some((e) => e.start <= n.getStart(sf) && e.end >= n.end);
      if (already) {
        /* handled by a require recipe */
      } else if (!isScopeBody) {
        manual(
          lineOf(n.getStart(sf)),
          "var-to-const-let",
          "var inside a nested block: block scoping would change visibility",
        );
      } else {
        let ok = true;
        let constOk = true;
        for (const d of decls) {
          if (!ts.isIdentifier(d.name)) {
            ok = false;
            break;
          }
          const name = d.name.text;
          const refs = identifiersNamed(scope, name).filter(isNameReference);
          const declCount = refs.filter(
            (i) =>
              (ts.isVariableDeclaration(i.parent) ||
                ts.isFunctionDeclaration(i.parent) ||
                ts.isParameter(i.parent)) &&
              i.parent.name === i,
          ).length;
          if (declCount > 1) ok = false;
          if (refs.some((i) => i.getStart(sf) < d.name.getStart(sf))) ok = false;
          if (!d.initializer || refs.some((i) => i !== d.name && isWriteTarget(i))) constOk = false;
        }
        if (!ok)
          manual(
            lineOf(n.getStart(sf)),
            "var-to-const-let",
            "var is redeclared or used before its declaration (hoisting); left as var",
          );
        else {
          const kwStart = n.declarationList.getStart(sf);
          edits.push({ start: kwStart, end: kwStart + 3, text: constOk ? "const" : "let" });
          mark("var-to-const-let", lineOf(kwStart));
        }
      }
    }
    ts.forEachChild(n, visitVars);
  };
  visitVars(sf);

  // ---------------- JSDoc → annotations ----------------
  const untyped: Untyped[] = [];
  const fnName = (f: ts.FunctionLikeDeclaration): string => {
    if (f.name && ts.isIdentifier(f.name)) return f.name.text;
    const p = f.parent;
    if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
    if (ts.isBinaryExpression(p)) return p.left.getText(sf).split(".").pop() ?? "anonymous";
    if (ts.isPropertyAssignment(p)) return p.name.getText(sf);
    return "anonymous";
  };
  const visitFns = (n: ts.Node) => {
    if (isFunctionLike(n)) {
      const name = fnName(n);
      const parenless =
        ts.isArrowFunction(n) &&
        !sf.text
          .slice(n.getStart(sf), n.parameters[0]?.getStart(sf) ?? n.getStart(sf))
          .includes("(");
      for (const p of n.parameters) {
        if (!ts.isIdentifier(p.name) || p.dotDotDotToken) {
          if (!ts.isIdentifier(p.name)) result.untypedParameters++;
          continue;
        }
        const jd = ts.getJSDocType(p);
        const conv = jd && jsDocTypeToTs(jd, sf);
        if (conv) {
          const opt = conv.optional && !p.initializer && !p.questionToken ? "?" : "";
          if (parenless)
            edits.push({
              start: p.getStart(sf),
              end: p.end,
              text: `(${p.name.text}${opt}: ${conv.text})`,
            });
          else edits.push({ start: p.name.end, end: p.name.end, text: `${opt}: ${conv.text}` });
          mark("jsdoc-to-annotations", lineOf(p.getStart(sf)));
        } else {
          if (jd)
            manual(
              lineOf(p.getStart(sf)),
              "jsdoc-to-annotations",
              `JSDoc type {${jd.getText(sf)}} has no safe TypeScript equivalent here`,
            );
          untyped.push({ fn: name, param: p, fnNode: n });
        }
      }
      const rt = ts.getJSDocReturnType(n);
      const conv = rt && jsDocTypeToTs(rt, sf);
      if (conv && !parenless && !n.type) {
        const close = sf.text.indexOf(")", n.parameters.end);
        if (close > -1) {
          edits.push({ start: close + 1, end: close + 1, text: `: ${conv.text}` });
          mark("jsdoc-to-annotations", lineOf(close));
        }
      }
    }
    ts.forEachChild(n, visitFns);
  };
  visitFns(sf);

  const finish = (): FileTransform => {
    result.untypedParameters += untyped.filter(
      (u) =>
        !result.ai.suggestions.some(
          (s) => s.applied && s.function === u.fn && s.parameter === u.param.name.getText(sf),
        ),
    ).length;
    const sorted = [...edits].sort((a, b) => b.start - a.start || b.end - a.end);
    for (let i = 1; i < sorted.length; i++) {
      if (
        sorted[i]!.end > sorted[i - 1]!.start &&
        !(sorted[i]!.start === sorted[i]!.end && sorted[i - 1]!.start === sorted[i - 1]!.end)
      ) {
        return { ...unsupported("Internal: overlapping edits; nothing applied"), status: "failed" };
      }
    }
    let out = text;
    for (const e of sorted) out = out.slice(0, e.start) + e.text + out.slice(e.end);
    const check = ts.createSourceFile(
      result.newPath,
      out,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const errs =
      (check as unknown as { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics ?? [];
    if (errs.length)
      return {
        ...unsupported(
          `Output failed to parse: ${ts.flattenDiagnosticMessageText(errs[0]!.messageText, " ")}`,
        ),
        status: "failed",
      };
    result.after = out;
    result.recipes = [
      { id: "rename-to-ts", version: recipeVersion("rename-to-ts"), count: 1, lines: [] },
    ];
    for (const [id, lines] of applied)
      result.recipes.push({ id, version: recipeVersion(id), count: lines.length, lines });
    return result;
  };

  if (!untyped.length) {
    result.ai = {
      status: "NOT_APPLICABLE",
      reason: "No untyped parameters remain after JSDoc conversion",
      suggestions: [],
      calls: [],
    };
    return finish();
  }
  if (!gateway || !gateway.configured) {
    result.ai.reason = gateway
      ? "No model provider configured (THESEUS_MODEL_PROVIDER=none)"
      : "Plan preview: model not called";
    return finish();
  }

  return (async () => {
    const list = untyped.map((u) => `${u.fn}(${u.param.name.getText(sf)})`).join(", ");
    const { output, record } = await gateway.run("suggest-parameter-types", PARAM_TYPES_TEMPLATE, {
      instructions: `Suggest a TypeScript type for each of these parameters: ${list}.\nUse only built-in TypeScript types or types declared in the source. Prefer precise types; use "unknown" when the code does not show enough. Respond with JSON only: {"suggestions":[{"function":string,"parameter":string,"type":string,"confidence":"high"|"medium"|"low","rationale":string}]}`,
      data: redactSecrets(text),
    });
    result.ai.calls = [record];
    if (!output) {
      result.ai.status = "FAILED";
      result.ai.reason =
        record.outcome === "error"
          ? `Model call failed: ${record.error}`
          : "Model output failed schema validation; nothing applied";
      return finish();
    }
    for (const s of output.suggestions) {
      const u = untyped.find(
        (x) => x.fn === s.function && x.param.name.getText(sf) === s.parameter,
      );
      const valid = !!u && isValidTsType(s.type) && s.confidence !== "low";
      if (u && valid) {
        const parenless =
          ts.isArrowFunction(u.fnNode) &&
          !sf.text.slice(u.fnNode.getStart(sf), u.param.getStart(sf)).includes("(");
        if (parenless)
          edits.push({
            start: u.param.getStart(sf),
            end: u.param.end,
            text: `(${u.param.name.getText(sf)}: ${s.type})`,
          });
        else edits.push({ start: u.param.name.end, end: u.param.name.end, text: `: ${s.type}` });
        mark("ai-parameter-types", lineOf(u.param.getStart(sf)));
      }
      result.ai.suggestions.push({
        ...s,
        applied: valid,
        line: u ? lineOf(u.param.getStart(sf)) : 0,
      });
    }
    result.ai.status = "PASSED";
    result.ai.reason = `${result.ai.suggestions.filter((s) => s.applied).length} of ${untyped.length} parameters typed by ${gateway.description}; marked AI-inferred`;
    return finish();
  })();
}
