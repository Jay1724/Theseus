/** Explicit verification states (spec §13). Each dimension is reported on its own. */
export type VerificationStatus =
  "NOT_RUN" | "RUNNING" | "PASSED" | "FAILED" | "PARTIAL" | "BLOCKED" | "NOT_APPLICABLE";

export type VerificationDimension =
  | "syntax"
  | "typecheck"
  | "build"
  | "tests_baseline"
  | "tests_transformed"
  | "behaviour_comparison"
  | "secret_scan"
  | "policy";

export interface VerificationCheck {
  dimension: VerificationDimension;
  status: VerificationStatus;
  summary: string;
  details?: string[];
  isolation?: "container" | "none";
  durationMs?: number;
}

export type Severity = "high" | "medium" | "low" | "info";

export interface Finding {
  ruleId: string;
  category: "security" | "debt" | "deprecation" | "policy";
  severity: Severity;
  title: string;
  path: string;
  line: number;
  /** Already redacted. Never contains a detected secret. */
  snippet: string;
  remediation: string;
}

export interface FileEntry {
  path: string;
  sha256: string;
  size: number;
}

export interface SnapshotManifest {
  files: FileEntry[];
  excluded: { path: string; reason: string }[];
}

export type CoverageStatus = "parsed" | "parse_failed" | "detected_not_parsed" | "excluded";

export interface DetectedTechnology {
  id: string;
  name: string;
  domain: "ios" | "android" | "web" | "backend" | "api" | "data" | "infrastructure" | "integration";
  kind: "language" | "framework" | "library" | "build" | "contract" | "config";
  files: number;
  evidence: string[];
  legacy?: { reason: string };
}

export type SymbolKind =
  "module" | "class" | "function" | "method" | "variable" | "import" | "export";

/**
 * OBSERVED: read directly from source. NAME_MATCHED: linked by a name used in one
 * file and declared once in another, without type resolution. UNRESOLVED: a
 * reference the analyser could not follow. INFERRED: suggested by a model.
 */
export type FactStatus = "OBSERVED" | "NAME_MATCHED" | "UNRESOLVED" | "INFERRED";

export interface CodeSymbol {
  id: string;
  path: string;
  kind: SymbolKind;
  name: string;
  startLine: number;
  endLine: number;
  status: FactStatus;
}

export type RelationKind = "CONTAINS" | "IMPORTS" | "EXPORTS" | "CALLS" | "DEPENDS_ON";

export interface CodeRelation {
  from: string;
  to: string;
  kind: RelationKind;
  path: string;
  line: number;
  status: FactStatus;
}

export interface AnalyzerInfo {
  id: string;
  version: string;
}
