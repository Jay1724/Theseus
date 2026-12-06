import ts from "typescript";
import { IR_VERSION } from "@theseus/domain";
import type { CodeRelation, CodeSymbol, Finding, IrModule } from "@theseus/domain";
import { redactSecrets } from "@theseus/domain";

/**
 * Language adapter backed by the official TypeScript compiler API (ADR 0004).
 * Handles JavaScript and TypeScript. Reports only what the syntax tree shows:
 * calls are not recorded because resolving them needs a full program and
 * type checker, which this release does not run during discovery.
 */
export const TS_ADAPTER = { id: "typescript-compiler", version: ts.version } as const;

export function supports(path: string): boolean {
  return /\.(c|m)?(j|t)sx?$/.test(path) && !path.endsWith(".d.ts");
}

function scriptKind(path: string): ts.ScriptKind {
  if (path.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (path.endsWith(".jsx")) return ts.ScriptKind.JSX;
  if (/\.(c|m)?ts$/.test(path)) return ts.ScriptKind.TS;
  return ts.ScriptKind.JS;
}

export function parseSource(path: string, text: string): ts.SourceFile {
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, scriptKind(path));
}

export function syntaxDiagnostics(sf: ts.SourceFile): { line: number; message: string }[] {
  const diags =
    (sf as unknown as { parseDiagnostics?: ts.DiagnosticWithLocation[] }).parseDiagnostics ?? [];
  return diags.map((d) => ({
    line: sf.getLineAndCharacterOfPosition(d.start).line + 1,
    message: ts.flattenDiagnosticMessageText(d.messageText, " "),
  }));
}

const line = (sf: ts.SourceFile, pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;

function requireTarget(node: ts.Node): string | undefined {
  if (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "require" &&
    node.arguments.length === 1 &&
    ts.isStringLiteral(node.arguments[0]!)
  )
    return (node.arguments[0] as ts.StringLiteral).text;
  return undefined;
}

export function resolveRelative(
  from: string,
  spec: string,
  known: Set<string>,
): string | undefined {
  if (!spec.startsWith(".")) return undefined;
  const dir = from.split("/").slice(0, -1);
  for (const part of spec.split("/")) {
    if (part === "..") dir.pop();
    else if (part !== ".") dir.push(part);
  }
  const p = dir.join("/");
  for (const cand of [
    p,
    `${p}.js`,
    `${p}.ts`,
    `${p}.jsx`,
    `${p}.tsx`,
    `${p}.cjs`,
    `${p}/index.js`,
    `${p}/index.ts`,
  ])
    if (known.has(cand)) return cand;
  return undefined;
}

export function analyseFile(
  snapshotId: string,
  path: string,
  text: string,
  known: Set<string>,
): { ir: IrModule; findings: Finding[] } {
  const sf = parseSource(path, text);
  const symbols: CodeSymbol[] = [];
  const relations: CodeRelation[] = [];
  const unsupported: IrModule["unsupported"] = [];
  const moduleId = `${snapshotId}:${path}#module`;
  const sid = (kind: string, name: string, l: number) =>
    `${snapshotId}:${path}#${kind}:${name}@${l}`;
  const add = (kind: CodeSymbol["kind"], name: string, node: ts.Node, parent = moduleId) => {
    const s = line(sf, node.getStart(sf));
    const id = sid(kind, name, s);
    symbols.push({
      id,
      path,
      kind,
      name,
      startLine: s,
      endLine: line(sf, node.end),
      status: "OBSERVED",
    });
    relations.push({ from: parent, to: id, kind: "CONTAINS", path, line: s, status: "OBSERVED" });
    return id;
  };
  symbols.push({
    id: moduleId,
    path,
    kind: "module",
    name: path,
    startLine: 1,
    endLine: line(sf, sf.end),
    status: "OBSERVED",
  });

  const addImport = (spec: string, node: ts.Node) => {
    const l = line(sf, node.getStart(sf));
    const resolved = resolveRelative(path, spec, known);
    if (spec.startsWith(".")) {
      relations.push({
        from: moduleId,
        to: resolved ? `${snapshotId}:${resolved}#module` : `unresolved:${spec}`,
        kind: "IMPORTS",
        path,
        line: l,
        status: resolved ? "OBSERVED" : "UNRESOLVED",
      });
    } else {
      relations.push({
        from: moduleId,
        to: `pkg:${spec}`,
        kind: "DEPENDS_ON",
        path,
        line: l,
        status: "OBSERVED",
      });
    }
  };

  const visit = (node: ts.Node, parent: string) => {
    let next = parent;
    if (ts.isFunctionDeclaration(node) && node.name)
      next = add("function", node.name.text, node, parent);
    else if (ts.isClassDeclaration(node) && node.name)
      next = add("class", node.name.text, node, parent);
    else if (ts.isMethodDeclaration(node) && ts.isIdentifier(node.name))
      next = add("method", node.name.text, node, parent);
    else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const init = node.initializer;
      if (ts.isFunctionExpression(init) || ts.isArrowFunction(init))
        next = add("function", node.name.text, node, parent);
      else if (
        parent === moduleId &&
        ts.isVariableDeclarationList(node.parent) &&
        ts.isVariableStatement(node.parent.parent) &&
        node.parent.parent.parent === sf
      )
        add("variable", node.name.text, node, parent);
    } else if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier))
      addImport(node.moduleSpecifier.text, node);
    else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    )
      addImport(node.moduleReference.expression.text, node);
    else if (ts.isCallExpression(node)) {
      const t = requireTarget(node);
      if (t) addImport(t, node);
      else if (ts.isIdentifier(node.expression) && node.expression.text === "require")
        unsupported.push({
          construct: "dynamic require",
          line: line(sf, node.getStart(sf)),
          reason: "Module name is not a string literal",
        });
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ) {
      const l = node.left.getText(sf);
      if (l === "module.exports" || /^(module\.)?exports\.\w+$/.test(l)) {
        const name = l === "module.exports" ? "default" : l.split(".").pop()!;
        const id = sid("export", name, line(sf, node.getStart(sf)));
        symbols.push({
          id,
          path,
          kind: "export",
          name,
          startLine: line(sf, node.getStart(sf)),
          endLine: line(sf, node.end),
          status: "OBSERVED",
        });
        relations.push({
          from: moduleId,
          to: id,
          kind: "EXPORTS",
          path,
          line: line(sf, node.getStart(sf)),
          status: "OBSERVED",
        });
      }
    } else if (ts.isWithStatement(node)) {
      unsupported.push({
        construct: "with statement",
        line: line(sf, node.getStart(sf)),
        reason: "Not allowed in TypeScript strict mode",
      });
    }
    ts.forEachChild(node, (c) => visit(c, next));
  };
  ts.forEachChild(sf, (c) => visit(c, moduleId));

  const ir: IrModule = {
    irVersion: IR_VERSION,
    snapshotId,
    path,
    language:
      scriptKind(path) === ts.ScriptKind.TS || scriptKind(path) === ts.ScriptKind.TSX
        ? "typescript"
        : "javascript",
    analyzer: { ...TS_ADAPTER },
    symbols,
    relations,
    unsupported,
    diagnostics: syntaxDiagnostics(sf),
  };
  return { ir, findings: jsFindings(sf, path, text) };
}

function jsFindings(sf: ts.SourceFile, path: string, text: string): Finding[] {
  const lines = text.split("\n");
  const out: Finding[] = [];
  const counts = new Map<string, number>();
  const push = (f: Omit<Finding, "path" | "snippet">) => {
    const n = (counts.get(f.ruleId) ?? 0) + 1;
    counts.set(f.ruleId, n);
    if (n > 25) return;
    out.push({
      ...f,
      path,
      snippet: redactSecrets((lines[f.line - 1] ?? "").trim()).slice(0, 160),
    });
  };
  let cjs = false;
  const visit = (node: ts.Node) => {
    const l = () => line(sf, node.getStart(sf));
    if (
      ts.isVariableStatement(node) &&
      (node.declarationList.flags & ts.NodeFlags.BlockScoped) === 0
    )
      push({
        ruleId: "js.var",
        category: "debt",
        severity: "low",
        title: "Function-scoped var declaration",
        line: l(),
        remediation: "Use const or let",
      });
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(sf);
      if (callee === "eval")
        push({
          ruleId: "js.eval",
          category: "security",
          severity: "high",
          title: "eval() executes arbitrary code",
          line: l(),
          remediation: "Remove eval; parse data explicitly",
        });
      if (requireTarget(node)) cjs = true;
      if (/\.success$/.test(callee))
        push({
          ruleId: "js.angularjs-success",
          category: "deprecation",
          severity: "high",
          title: "$http .success() removed in AngularJS 1.6",
          line: l(),
          remediation: "Use promises (then/async)",
        });
      if (
        /\.html$/.test(callee) &&
        node.arguments.length === 1 &&
        !ts.isStringLiteral(node.arguments[0]!)
      )
        push({
          ruleId: "js.html-injection",
          category: "security",
          severity: "medium",
          title: "Dynamic HTML injection (XSS risk)",
          line: l(),
          remediation: "Set text, or render through a component",
        });
    }
    if (ts.isNewExpression(node) && node.expression.getText(sf) === "Function")
      push({
        ruleId: "js.eval",
        category: "security",
        severity: "high",
        title: "new Function() executes arbitrary code",
        line: l(),
        remediation: "Remove dynamic code generation",
      });
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText(sf) === "async" &&
      node.initializer.kind === ts.SyntaxKind.FalseKeyword
    )
      push({
        ruleId: "js.sync-xhr",
        category: "deprecation",
        severity: "high",
        title: "Synchronous request blocks the UI",
        line: l(),
        remediation: "Use async fetch",
      });
    if (ts.isBinaryExpression(node)) {
      const k = node.operatorToken.kind;
      if (k === ts.SyntaxKind.EqualsEqualsToken || k === ts.SyntaxKind.ExclamationEqualsToken)
        push({
          ruleId: "js.loose-equality",
          category: "debt",
          severity: "low",
          title: "Loose equality with type coercion",
          line: l(),
          remediation: "Use === / !== (check behaviour first)",
        });
      if (
        k === ts.SyntaxKind.EqualsToken &&
        node.left.getText(sf).endsWith(".innerHTML") &&
        !ts.isStringLiteralLike(node.right)
      )
        push({
          ruleId: "js.html-injection",
          category: "security",
          severity: "medium",
          title: "Dynamic innerHTML assignment (XSS risk)",
          line: l(),
          remediation: "Use textContent or a component",
        });
      if (k === ts.SyntaxKind.EqualsToken && node.left.getText(sf).startsWith("module.exports"))
        cjs = true;
    }
    if (ts.isStringLiteralLike(node) && /^http:\/\/(?!localhost|127\.0\.0\.1)/.test(node.text))
      push({
        ruleId: "js.http",
        category: "security",
        severity: "medium",
        title: "Plain HTTP endpoint",
        line: l(),
        remediation: "Use HTTPS",
      });
    ts.forEachChild(node, visit);
  };
  visit(sf);
  if (cjs)
    out.push({
      ruleId: "js.commonjs",
      category: "debt",
      severity: "info",
      title: "CommonJS module",
      path,
      line: 1,
      snippet: "",
      remediation: "Candidate for TypeScript / ES modules",
    });
  return out;
}
