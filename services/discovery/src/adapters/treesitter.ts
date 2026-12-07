import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import Parser from "web-tree-sitter";
import { IR_VERSION } from "@theseus/domain";
import type { CodeRelation, CodeSymbol, IrModule, SymbolKind } from "@theseus/domain";

/**
 * Tree-sitter language adapters (ADR 0004): Swift, Objective-C, Kotlin, Java,
 * C# and Python, using prebuilt WebAssembly grammars (no native compilation).
 *
 * What is OBSERVED: declarations, imports and import targets that resolve to a
 * file by package, namespace, module path or header name. What is NAME_MATCHED:
 * a type used in one file and declared (once) in another, linked by name only,
 * because these parsers do not resolve types. Nothing else is claimed.
 */
type Lang = "swift" | "objc" | "kotlin" | "java" | "c_sharp" | "python";

const EXT: Record<string, Lang> = {
  ".swift": "swift",
  ".m": "objc",
  ".mm": "objc",
  ".h": "objc",
  ".kt": "kotlin",
  ".kts": "kotlin",
  ".java": "java",
  ".cs": "c_sharp",
  ".py": "python",
};

const require_ = createRequire(import.meta.url);
const WASM_DIR = join(dirname(require_.resolve("tree-sitter-wasms/package.json")), "out");
const GRAMMAR_VERSION = (require_("tree-sitter-wasms/package.json") as { version: string }).version;

export const TREE_SITTER_ADAPTER = {
  id: "tree-sitter",
  version: `wasms-${GRAMMAR_VERSION}`,
} as const;

export function treeSitterLanguage(path: string): Lang | undefined {
  const i = path.lastIndexOf(".");
  return i < 0 ? undefined : EXT[path.slice(i).toLowerCase()];
}

let ready: Promise<void> | undefined;
const languages = new Map<Lang, Parser.Language>();

async function parserFor(lang: Lang): Promise<Parser> {
  ready ??= Parser.init();
  await ready;
  let language = languages.get(lang);
  if (!language) {
    language = await Parser.Language.load(join(WASM_DIR, `tree-sitter-${lang}.wasm`));
    languages.set(lang, language);
  }
  const p = new Parser();
  p.setLanguage(language);
  return p;
}

type Node = Parser.SyntaxNode;

function walk(n: Node, visit: (n: Node) => void) {
  visit(n);
  for (const c of n.namedChildren) walk(c, visit);
}

const NAME_TYPES = new Set([
  "type_identifier",
  "simple_identifier",
  "identifier",
  "scoped_identifier",
  "qualified_name",
  "dotted_name",
]);

function nameOf(n: Node): string | undefined {
  const field = n.childForFieldName("name");
  if (field) return field.text;
  for (const c of n.namedChildren) if (NAME_TYPES.has(c.type)) return c.text;
  return undefined;
}

interface Extracted {
  pkg?: string;
  imports: { spec: string; line: number; local?: boolean }[];
  decls: { kind: SymbolKind; name: string; start: number; end: number }[];
  typeRefs: Set<string>;
  hadErrors: boolean;
}

const TYPE_DECL: Record<Lang, string[]> = {
  swift: ["class_declaration", "protocol_declaration"],
  objc: ["class_interface", "class_implementation", "protocol_declaration"],
  kotlin: ["class_declaration", "object_declaration"],
  java: ["class_declaration", "interface_declaration", "enum_declaration", "record_declaration"],
  c_sharp: [
    "class_declaration",
    "interface_declaration",
    "struct_declaration",
    "enum_declaration",
    "record_declaration",
  ],
  python: ["class_definition"],
};
const FN_DECL: Record<Lang, string[]> = {
  swift: ["function_declaration", "protocol_function_declaration"],
  objc: ["method_definition", "method_declaration"],
  kotlin: ["function_declaration"],
  java: ["method_declaration", "constructor_declaration"],
  c_sharp: ["method_declaration", "constructor_declaration"],
  python: ["function_definition"],
};
const TYPE_REF: Record<Lang, string[]> = {
  swift: ["type_identifier"],
  objc: ["type_identifier"],
  kotlin: ["type_identifier"],
  java: ["type_identifier"],
  c_sharp: ["identifier"],
  python: [],
};

function extract(lang: Lang, root: Node): Extracted {
  const out: Extracted = { imports: [], decls: [], typeRefs: new Set(), hadErrors: root.hasError };
  const line = (n: Node) => n.startPosition.row + 1;
  walk(root, (n) => {
    const t = n.type;
    // Package / namespace
    if (
      (lang === "java" && t === "package_declaration") ||
      (lang === "kotlin" && t === "package_header")
    )
      out.pkg = n.namedChildren.find((c) => NAME_TYPES.has(c.type))?.text;
    if (
      lang === "c_sharp" &&
      (t === "namespace_declaration" || t === "file_scoped_namespace_declaration")
    )
      out.pkg = nameOf(n);

    // Imports
    if (lang === "swift" && t === "import_declaration") {
      const id = n.namedChildren.find((c) => c.type === "identifier");
      if (id) out.imports.push({ spec: id.text, line: line(n) });
    }
    if (lang === "objc" && t === "preproc_include") {
      const p = n.childForFieldName("path") ?? n.namedChildren[0];
      if (p)
        out.imports.push({
          spec: p.text.replace(/^["<]|[">]$/g, ""),
          line: line(n),
          local: p.type === "string_literal",
        });
    }
    if (lang === "kotlin" && t === "import_header") {
      const id = n.namedChildren.find((c) => c.type === "identifier");
      if (id)
        out.imports.push({ spec: id.text + (/\.\*\s*$/.test(n.text) ? ".*" : ""), line: line(n) });
    }
    if (lang === "java" && t === "import_declaration") {
      const id = n.namedChildren.find((c) => NAME_TYPES.has(c.type));
      if (id)
        out.imports.push({
          spec: id.text + (n.namedChildren.some((c) => c.type === "asterisk") ? ".*" : ""),
          line: line(n),
        });
    }
    if (lang === "c_sharp" && t === "using_directive") {
      const id = n.namedChildren.find((c) => NAME_TYPES.has(c.type));
      if (id) out.imports.push({ spec: id.text, line: line(n) });
    }
    if (lang === "python" && t === "import_statement")
      for (const c of n.namedChildren)
        if (c.type === "dotted_name" || c.type === "aliased_import")
          out.imports.push({ spec: (c.childForFieldName("name") ?? c).text, line: line(n) });
    if (lang === "python" && t === "import_from_statement") {
      const m = n.childForFieldName("module_name");
      if (m) out.imports.push({ spec: m.text, line: line(n) });
    }

    // Declarations
    if (TYPE_DECL[lang].includes(t)) {
      const name = nameOf(n);
      if (name) out.decls.push({ kind: "class", name, start: line(n), end: n.endPosition.row + 1 });
    }
    if (FN_DECL[lang].includes(t)) {
      let name = nameOf(n);
      if (lang === "objc")
        name =
          n.namedChildren.find((c) => c.type === "identifier" || c.type === "keyword_selector")
            ?.text ?? name;
      if (name)
        out.decls.push({ kind: "function", name, start: line(n), end: n.endPosition.row + 1 });
    }
    if (
      TYPE_REF[lang].includes(t) &&
      (lang !== "c_sharp" ||
        [
          "variable_declaration",
          "object_creation_expression",
          "parameter",
          "property_declaration",
          "field_declaration",
        ].includes(n.parent?.type ?? ""))
    )
      out.typeRefs.add(n.text);
  });
  return out;
}

export interface TreeSitterResult {
  ir: IrModule[];
  failed: { path: string; error: string }[];
}

const stripExt = (p: string) => p.replace(/\.[^./]+$/, "");

/** Parse every supported file and resolve imports across the snapshot. */
export async function analyseWithTreeSitter(
  snapshotId: string,
  files: Map<string, string>,
): Promise<TreeSitterResult> {
  const parsed = new Map<string, { lang: Lang; x: Extracted }>();
  const failed: TreeSitterResult["failed"] = [];
  for (const [path, text] of files) {
    const lang = treeSitterLanguage(path);
    if (!lang) continue;
    try {
      const parser = await parserFor(lang);
      const tree = parser.parse(text);
      parsed.set(path, { lang, x: extract(lang, tree.rootNode) });
      tree.delete();
      parser.delete();
    } catch (e) {
      failed.push({ path, error: String(e).slice(0, 200) });
    }
  }

  // Indexes for resolution.
  const byFqn = new Map<string, string>(); // java/kotlin: pkg.Type → path
  const byPkg = new Map<string, string[]>(); // java/kotlin/c#: package or namespace → paths
  const byTypeName = new Map<string, string[]>();
  const byBase = new Map<string, string[]>(); // objc headers
  for (const [path, { x }] of parsed) {
    if (x.pkg) byPkg.set(x.pkg, [...(byPkg.get(x.pkg) ?? []), path]);
    const fileType = path
      .split("/")
      .pop()!
      .replace(/\.[^.]+$/, "");
    for (const name of new Set([
      ...x.decls.filter((d) => d.kind === "class").map((d) => d.name),
      fileType,
    ])) {
      if (x.pkg) byFqn.set(`${x.pkg}.${name}`, path);
    }
    for (const d of x.decls.filter((d) => d.kind === "class"))
      byTypeName.set(d.name, [...new Set([...(byTypeName.get(d.name) ?? []), path])]);
    const base = path.split("/").pop()!;
    byBase.set(base, [...(byBase.get(base) ?? []), path]);
  }
  const pyModules = new Map<string, string>();
  for (const p of parsed.keys())
    if (p.endsWith(".py")) {
      const mod = stripExt(p).replace(/\/__init__$/, "");
      const parts = mod.split("/");
      for (let i = 0; i < parts.length; i++) pyModules.set(parts.slice(i).join("."), p);
    }

  const resolve = (from: string, lang: Lang, spec: string, local?: boolean): string[] => {
    if (lang === "java" || lang === "kotlin") {
      if (spec.endsWith(".*")) return byPkg.get(spec.slice(0, -2)) ?? [];
      const hit = byFqn.get(spec);
      return hit ? [hit] : [];
    }
    if (lang === "c_sharp") return byPkg.get(spec) ?? [];
    if (lang === "objc") {
      if (!local) return [];
      const base = spec.split("/").pop()!;
      const cands = byBase.get(base) ?? [];
      const dir = from.split("/").slice(0, -1).join("/");
      const same = cands.find((c) => c.startsWith(dir + "/"));
      return same ? [same] : cands.slice(0, 1);
    }
    if (lang === "python") {
      if (spec.startsWith(".")) {
        const dots = spec.match(/^\.+/)![0].length;
        const dir = from.split("/").slice(0, -1);
        for (let i = 1; i < dots; i++) dir.pop();
        const rest = spec.slice(dots).replace(/\./g, "/");
        const base = [...dir, ...(rest ? [rest] : [])].join("/");
        return [`${base}.py`, `${base}/__init__.py`].filter((p) => parsed.has(p)).slice(0, 1);
      }
      const hit = pyModules.get(spec);
      return hit ? [hit] : [];
    }
    if (lang === "swift") {
      // Swift imports name modules. A module that matches a folder of Swift files is internal.
      const dirs = [...parsed.keys()].filter(
        (p) => p.endsWith(".swift") && p.split("/").slice(-2, -1)[0] === spec,
      );
      return dirs.slice(0, 1);
    }
    return [];
  };

  const ir: IrModule[] = [];
  for (const [path, { lang, x }] of parsed) {
    const moduleId = `${snapshotId}:${path}#module`;
    const symbols: CodeSymbol[] = [
      {
        id: moduleId,
        path,
        kind: "module",
        name: path,
        startLine: 1,
        endLine: (files.get(path) ?? "").split("\n").length,
        status: "OBSERVED",
      },
    ];
    const relations: CodeRelation[] = [];
    for (const d of x.decls) {
      const id = `${snapshotId}:${path}#${d.kind}:${d.name}@${d.start}`;
      symbols.push({
        id,
        path,
        kind: d.kind,
        name: d.name,
        startLine: d.start,
        endLine: d.end,
        status: "OBSERVED",
      });
      relations.push({
        from: moduleId,
        to: id,
        kind: "CONTAINS",
        path,
        line: d.start,
        status: "OBSERVED",
      });
    }
    const linked = new Set<string>();
    for (const imp of x.imports) {
      const targets = resolve(path, lang, imp.spec, imp.local).filter((t) => t !== path);
      if (targets.length) {
        for (const t of targets) {
          linked.add(t);
          relations.push({
            from: moduleId,
            to: `${snapshotId}:${t}#module`,
            kind: "IMPORTS",
            path,
            line: imp.line,
            status: "OBSERVED",
          });
        }
      } else if (lang === "python" && imp.spec.startsWith(".")) {
        relations.push({
          from: moduleId,
          to: `unresolved:${imp.spec}`,
          kind: "IMPORTS",
          path,
          line: imp.line,
          status: "UNRESOLVED",
        });
      } else {
        relations.push({
          from: moduleId,
          to: `pkg:${imp.spec}`,
          kind: "DEPENDS_ON",
          path,
          line: imp.line,
          status: "OBSERVED",
        });
      }
    }
    // Same-package or same-module type use, linked by name only.
    const own = new Set(x.decls.map((d) => d.name));
    for (const ref of x.typeRefs) {
      if (own.has(ref)) continue;
      const decl = byTypeName.get(ref);
      if (!decl || decl.length !== 1 || decl[0] === path || linked.has(decl[0]!)) continue;
      const target = decl[0]!;
      if (
        treeSitterLanguage(target) !== lang &&
        !(lang === "kotlin" && treeSitterLanguage(target) === "java")
      )
        continue;
      linked.add(target);
      relations.push({
        from: moduleId,
        to: `${snapshotId}:${target}#module`,
        kind: "IMPORTS",
        path,
        line: 1,
        status: "NAME_MATCHED",
      });
    }
    ir.push({
      irVersion: IR_VERSION,
      snapshotId,
      path,
      language: lang === "c_sharp" ? "csharp" : lang === "objc" ? "objective-c" : lang,
      analyzer: { ...TREE_SITTER_ADAPTER },
      symbols,
      relations,
      unsupported: [],
      diagnostics: x.hadErrors
        ? [
            {
              line: 0,
              message:
                "Parser recovered from syntax it does not fully support; declarations and imports were still read",
            },
          ]
        : [],
    });
  }
  return { ir, failed };
}
