import type { CoverageStatus, DetectedTechnology, Finding, IrModule } from "@theseus/domain";
import { findSecrets, redactSecrets } from "@theseus/domain";
import { analyseFile, supports, TS_ADAPTER } from "./adapters/typescript";
import { detectTechnologies, extractDependencies, languageOf, type Dependency } from "./detect";
import { buildArchitecture, type Architecture } from "./architecture";
import { analyseWithTreeSitter, TREE_SITTER_ADAPTER } from "./adapters/treesitter";

export * from "./ingest";
export * from "./storage";
export * from "./detect";
export { TS_ADAPTER, parseSource, syntaxDiagnostics, resolveRelative } from "./adapters/typescript";

export interface FileCoverage {
  path: string;
  language?: string;
  status: CoverageStatus;
  adapter?: string;
  note?: string;
}

export interface Stage {
  id: string;
  status: "PASSED" | "FAILED" | "PARTIAL";
  summary: string;
}

export interface Candidate {
  path: string;
  packId: string;
  reason: string;
}

export interface AnalysisResult {
  technologies: DetectedTechnology[];
  dependencies: Dependency[];
  coverage: FileCoverage[];
  ir: IrModule[];
  findings: Finding[];
  candidates: Candidate[];
  stages: Stage[];
  complete: boolean;
}

const isTestFile = (p: string) => /(^|\/)(__tests__|tests?)\/|\.(test|spec)\.[cm]?[jt]sx?$/.test(p);

/** Discovery pipeline steps 4–13 (spec §11) over one immutable snapshot. */
export function analyseSnapshot(snapshotId: string, files: Map<string, string>): AnalysisResult {
  const stages: Stage[] = [];
  const known = new Set(files.keys());

  const dependencies = extractDependencies(files);
  stages.push({
    id: "dependencies",
    status: "PASSED",
    summary: `${dependencies.length} declared dependencies`,
  });

  const technologies = detectTechnologies(files, dependencies);
  stages.push({
    id: "detection",
    status: "PASSED",
    summary: `${technologies.length} technologies detected`,
  });

  const coverage: FileCoverage[] = [];
  const ir: IrModule[] = [];
  const findings: Finding[] = [];
  let parseFailures = 0;

  for (const [path, text] of files) {
    const language = languageOf(path);
    if (supports(path)) {
      try {
        const r = analyseFile(snapshotId, path, text, known);
        ir.push(r.ir);
        findings.push(...r.findings);
        const failed = r.ir.diagnostics.length > 0;
        if (failed) parseFailures++;
        coverage.push({
          path,
          language,
          status: failed ? "parse_failed" : "parsed",
          adapter: `${TS_ADAPTER.id}@${TS_ADAPTER.version}`,
          note: failed ? r.ir.diagnostics[0]?.message : undefined,
        });
      } catch (e) {
        parseFailures++;
        coverage.push({
          path,
          language,
          status: "parse_failed",
          adapter: TS_ADAPTER.id,
          note: String(e),
        });
      }
    } else {
      coverage.push({
        path,
        language,
        status: "detected_not_parsed",
        note: language ? "No parser adapter for this language yet" : undefined,
      });
    }
    for (const s of findSecrets(text)) {
      const line = text.split("\n")[s.line - 1] ?? "";
      findings.push({
        ruleId: s.ruleId,
        category: "security",
        severity: "high",
        title: s.title,
        path,
        line: s.line,
        snippet: redactSecrets(line.trim()).slice(0, 160),
        remediation: "Move to a secrets vault and rotate the credential",
      });
    }
  }
  const parseable = coverage.filter((c) => c.adapter).length;
  stages.push({
    id: "parsing",
    status: parseFailures === 0 ? "PASSED" : parseFailures < parseable ? "PARTIAL" : "FAILED",
    summary: `${parseable - parseFailures} of ${parseable} supported files parsed; ${coverage.filter((c) => c.status === "detected_not_parsed").length} files detected without a parser`,
  });
  stages.push({
    id: "graph",
    status: "PASSED",
    summary: `${ir.reduce((a, m) => a + m.symbols.length, 0)} symbols, ${ir.reduce((a, m) => a + m.relations.length, 0)} relations`,
  });
  stages.push({ id: "assessment", status: "PASSED", summary: `${findings.length} findings` });
  stages.push({
    id: "business-rules",
    status: "PARTIAL",
    summary: "Not implemented in this release: no business rules are claimed",
  });

  const candidates: Candidate[] = coverage
    .filter((c) => c.status === "parsed" && /\.(c)?js$/.test(c.path) && !isTestFile(c.path))
    .map((c) => ({
      path: c.path,
      packId: "javascript-to-typescript",
      reason: "Parsed JavaScript module",
    }));

  return {
    technologies,
    dependencies,
    coverage,
    ir,
    findings,
    candidates,
    stages,
    complete: stages.every((s) => s.status === "PASSED" || s.id === "business-rules"),
  };
}

export * from "./architecture";
export * from "./history";
export { treeSitterLanguage } from "./adapters/treesitter";
export { analyseWithTreeSitter, TREE_SITTER_ADAPTER };

export interface FullAnalysis extends AnalysisResult {
  architecture: Architecture;
}

/**
 * The whole discovery pipeline: the TypeScript compiler for JS/TS, Tree-sitter
 * for Swift, Objective-C, Kotlin, Java, C# and Python, then the architecture map.
 */
export async function analyseSnapshotFull(
  snapshotId: string,
  files: Map<string, string>,
): Promise<FullAnalysis> {
  const base = analyseSnapshot(snapshotId, files);
  const ts = await analyseWithTreeSitter(snapshotId, files);
  const parsedBy = new Map(ts.ir.map((m) => [m.path, m]));
  const failed = new Map(ts.failed.map((f) => [f.path, f.error]));
  for (const c of base.coverage) {
    const m = parsedBy.get(c.path);
    if (m) {
      c.status = "parsed";
      c.adapter = `${TREE_SITTER_ADAPTER.id}@${TREE_SITTER_ADAPTER.version}`;
      c.note = m.diagnostics[0]?.message;
    } else if (failed.has(c.path)) {
      c.status = "parse_failed";
      c.adapter = TREE_SITTER_ADAPTER.id;
      c.note = failed.get(c.path);
    }
  }
  const ir = [...base.ir, ...ts.ir];
  const parsing = base.stages.find((s) => s.id === "parsing")!;
  const parseable = base.coverage.filter((c) => c.adapter).length;
  const parseFailed = base.coverage.filter((c) => c.status === "parse_failed").length;
  parsing.status = parseFailed === 0 ? "PASSED" : parseFailed < parseable ? "PARTIAL" : "FAILED";
  parsing.summary = `${parseable - parseFailed} of ${parseable} supported files parsed (TypeScript compiler, Tree-sitter); ${base.coverage.filter((c) => c.status === "detected_not_parsed").length} files detected without a parser`;
  const graph = base.stages.find((s) => s.id === "graph")!;
  graph.summary = `${ir.reduce((a, m) => a + m.symbols.length, 0)} symbols, ${ir.reduce((a, m) => a + m.relations.length, 0)} relations`;
  const architecture = buildArchitecture(files, ir);
  base.stages.splice(base.stages.indexOf(graph) + 1, 0, {
    id: "architecture",
    status: "PASSED",
    summary: `${architecture.components.length} components in ${architecture.lanes.length} platform lanes, ${architecture.edges.length} dependencies`,
  });
  return {
    ...base,
    ir,
    architecture,
    complete: base.stages.every((s) => s.status === "PASSED" || s.id === "business-rules"),
  };
}
