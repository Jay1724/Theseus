import { mkdtemp, mkdir, writeFile, rm, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import ts from "typescript";
import { findSecrets } from "@theseus/domain";
import type { VerificationCheck, VerificationStatus } from "@theseus/domain";
import type { StandardsProfile } from "@theseus/standards";
import type { Runner } from "./runner";

export * from "./runner";

export interface ChangedFile {
  path: string;
  newPath: string;
  after: string;
  untypedParameters: number;
}

export interface VerifyInput {
  /** Every file of the source snapshot, unchanged. */
  snapshot: Map<string, string>;
  changes: ChangedFile[];
  profile: StandardsProfile;
  runner: Runner;
  allowUnisolatedExecution: boolean;
  externalModules: string[];
}

export interface VerificationReport {
  checks: VerificationCheck[];
  gatesPassed: boolean;
  requiredGates: string[];
  testCoverage: { test: string; covers: string[] }[];
  runner: { id: string; isolated: boolean };
  typescriptVersion: string;
}

const TEST_RE = /(^|\/)(__tests__|tests?)\/.+\.(c|m)?js$|\.(test|spec)\.(c|m)?js$/;
const CODE_RE = /\.(c|m)?(j|t)sx?$/;

async function writeTree(root: string, files: Map<string, string>) {
  for (const [p, content] of files) {
    const full = join(root, p);
    if (!full.startsWith(root + "/")) throw new Error(`Refusing to write outside workspace: ${p}`);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, content);
  }
}

async function exists(p: string) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

export interface TapResult {
  name: string;
  ok: boolean;
}

/** Parses node:test TAP output into flat test results (top-level and nested). */
export function parseTap(out: string): TapResult[] {
  const results: TapResult[] = [];
  for (const line of out.split("\n")) {
    const m = line.match(/^\s*(not ok|ok) \d+ - (.+?)(?:\s+#\s*(SKIP|TODO).*)?$/);
    if (m && !m[3]) results.push({ name: m[2]!.trim(), ok: m[1] === "ok" });
  }
  return results;
}

function requireTargets(path: string, text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/require\(\s*['"](\.[^'"]+)['"]\s*\)/g)) {
    const dir = path.split("/").slice(0, -1);
    for (const part of m[1]!.split("/")) {
      if (part === "..") dir.pop();
      else if (part !== ".") dir.push(part);
    }
    out.push(dir.join("/"));
  }
  return out;
}

/** Which test files load which changed modules, following relative requires transitively. */
export function testCoverage(
  snapshot: Map<string, string>,
  changed: string[],
): { test: string; covers: string[] }[] {
  const strip = (p: string) => p.replace(/\.(c|m)?js$/, "");
  const known = new Map<string, string>();
  for (const p of snapshot.keys()) if (/\.(c|m)?js$/.test(p)) known.set(strip(p), p);
  const changedSet = new Set(changed.map(strip));
  const out: { test: string; covers: string[] }[] = [];
  for (const test of [...snapshot.keys()].filter((p) => TEST_RE.test(p))) {
    const seen = new Set<string>();
    const queue = [test];
    while (queue.length) {
      const cur = queue.pop()!;
      for (const t of requireTargets(cur, snapshot.get(cur) ?? "")) {
        const key = t.replace(/\/index$/, "");
        const file = known.get(t) ?? known.get(`${key}/index`);
        if (file && !seen.has(strip(file))) {
          seen.add(strip(file));
          queue.push(file);
        }
      }
    }
    out.push({
      test,
      covers: [...seen].filter((s) => changedSet.has(s)).map((s) => known.get(s)!),
    });
  }
  return out;
}

export async function verify(input: VerifyInput): Promise<VerificationReport> {
  const { snapshot, changes, profile, runner } = input;
  const checks: VerificationCheck[] = [];
  const add = (c: VerificationCheck) => checks.push(c);
  const tsOptions = profile.typescript?.compilerOptions ?? {};

  // 1. Syntax: every changed file must parse as TypeScript.
  const syntaxErrors: string[] = [];
  for (const c of changes) {
    const sf = ts.createSourceFile(
      c.newPath,
      c.after,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    for (const d of (sf as unknown as { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics ??
      [])
      syntaxErrors.push(
        `${c.newPath}:${sf.getLineAndCharacterOfPosition(d.start ?? 0).line + 1} ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`,
      );
  }
  add({
    dimension: "syntax",
    status: syntaxErrors.length ? "FAILED" : "PASSED",
    summary: syntaxErrors.length
      ? `${syntaxErrors.length} syntax errors`
      : `${changes.length} files parse as TypeScript`,
    details: syntaxErrors,
  });

  // Build the transformed workspace: snapshot minus originals plus outputs.
  const transformed = new Map(snapshot);
  for (const c of changes) {
    transformed.delete(c.path);
    transformed.set(c.newPath, c.after);
  }
  const ambient = input.externalModules.length
    ? input.externalModules.map((m) => `declare module ${JSON.stringify(m)};`).join("\n") + "\n"
    : "export {};\n";
  transformed.set("theseus-ambient.d.ts", ambient);
  const hasPackageJson = [...snapshot.keys()].some((p) => p === "package.json");
  transformed.set(
    "tsconfig.theseus.json",
    JSON.stringify(
      {
        compilerOptions: {
          ...tsOptions,
          outDir: "theseus-dist",
          rootDir: ".",
          noEmitOnError: false,
          typeRoots: [runner.toolchain.typeRoots],
          types: hasPackageJson ? ["node"] : [],
        },
        include: ["**/*.ts", "**/*.cts", "**/*.mts", "**/*.js", "**/*.cjs"],
        exclude: ["theseus-dist", "node_modules", "**/*.jsx", "**/*.tsx"],
      },
      null,
      2,
    ),
  );

  const work = await mkdtemp(join(tmpdir(), "theseus-verify-"));
  const baseDir = join(work, "baseline");
  const newDir = join(work, "transformed");
  try {
    await writeTree(baseDir, snapshot);
    await writeTree(newDir, transformed);

    // 2 + 3. Type check and build in one compiler run inside the runner.
    const tsc = await runner.run({
      nodeArgs: [runner.toolchain.tsc, "-p", "tsconfig.theseus.json", "--pretty", "false"],
      cwd: newDir,
      timeoutMs: 120_000,
      executesRepoCode: false,
    });
    const isolation = runner.isolated ? "container" : "none";
    const diag = (tsc.stdout + tsc.stderr).split("\n").filter((l) => /error TS\d+/.test(l));
    const changedNew = new Set(changes.map((c) => c.newPath));
    const inChanged = diag.filter((l) => changedNew.has(l.split("(")[0]!));
    const elsewhere = diag.filter((l) => !changedNew.has(l.split("(")[0]!));
    let tcStatus: VerificationStatus = "PASSED";
    if (tsc.timedOut) tcStatus = "FAILED";
    else if (inChanged.length) tcStatus = "FAILED";
    else if (elsewhere.length) tcStatus = "PARTIAL";
    add({
      dimension: "typecheck",
      status: tcStatus,
      summary: tsc.timedOut
        ? "Compiler timed out"
        : inChanged.length
          ? `${inChanged.length} type errors in transformed files`
          : elsewhere.length
            ? `Transformed files clean; ${elsewhere.length} errors in files not part of this change`
            : `No type errors under profile ${profile.id}@${profile.version}`,
      details: [
        ...diag.slice(0, 50),
        input.externalModules.length
          ? `Dependencies are not installed: ${input.externalModules.length} external modules typed as any (${input.externalModules.slice(0, 8).join(", ")})`
          : "",
        hasPackageJson ? "Node.js type definitions supplied by the verification toolchain" : "",
      ].filter(Boolean),
      isolation,
      durationMs: tsc.durationMs,
    });

    const missing: string[] = [];
    for (const c of changes) {
      const out = join(
        newDir,
        "theseus-dist",
        c.newPath
          .replace(/\.cts$/, ".cjs")
          .replace(/\.mts$/, ".mjs")
          .replace(/\.ts$/, ".js"),
      );
      if (!(await exists(out))) missing.push(c.newPath);
    }
    add({
      dimension: "build",
      status: tsc.timedOut ? "FAILED" : missing.length ? "FAILED" : "PASSED",
      summary: missing.length
        ? `${missing.length} files produced no output`
        : `Emitted JavaScript for ${changes.length} transformed files`,
      details: missing,
      isolation,
    });

    // Copy non-code assets (package.json, JSON fixtures) next to the emitted build.
    for (const [p, content] of transformed) {
      if (!CODE_RE.test(p) && !p.startsWith("tsconfig.theseus")) {
        const dest = join(newDir, "theseus-dist", p);
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, content);
      }
    }

    // 4–6. Tests and behavioural comparison.
    const coverage = testCoverage(
      snapshot,
      changes.map((c) => c.path),
    );
    const tests = coverage.map((c) => c.test);
    const relevant = coverage.filter((c) => c.covers.length);
    const uncovered = changes
      .filter((c) => !relevant.some((r) => r.covers.includes(c.path)))
      .map((c) => c.path);
    const mayExecute = runner.isolated || input.allowUnisolatedExecution;
    if (!tests.length) {
      add({
        dimension: "tests_baseline",
        status: "NOT_APPLICABLE",
        summary: "No test files found in the snapshot",
      });
      add({
        dimension: "tests_transformed",
        status: "NOT_APPLICABLE",
        summary: "No test files found in the snapshot",
      });
      add({
        dimension: "behaviour_comparison",
        status: "BLOCKED",
        summary: "No tests exercise the changed files: behavioural equivalence cannot be claimed",
      });
    } else if (!mayExecute) {
      const why =
        "Tests execute repository code and the runner is not isolated. Use THESEUS_RUNNER=docker.";
      add({ dimension: "tests_baseline", status: "BLOCKED", summary: why });
      add({ dimension: "tests_transformed", status: "BLOCKED", summary: why });
      add({
        dimension: "behaviour_comparison",
        status: "BLOCKED",
        summary: "Tests could not run, so behaviour was not compared",
      });
    } else {
      const args = ["--test", "--test-reporter=tap", "--test-concurrency=1", ...tests];
      const base = await runner.run({
        nodeArgs: args,
        cwd: baseDir,
        timeoutMs: 120_000,
        executesRepoCode: true,
      });
      const next = await runner.run({
        nodeArgs: args,
        cwd: join(newDir, "theseus-dist"),
        timeoutMs: 120_000,
        executesRepoCode: true,
      });
      const b = parseTap(base.stdout);
      const n = parseTap(next.stdout);
      const bFail = b.filter((t) => !t.ok);
      const nFail = n.filter((t) => !t.ok);
      const unisolatedNote = runner.isolated
        ? []
        : [
            "Executed WITHOUT isolation (THESEUS_ALLOW_UNISOLATED_EXECUTION=true). Development fixtures only.",
          ];
      add({
        dimension: "tests_baseline",
        status: base.timedOut
          ? "FAILED"
          : !b.length
            ? "FAILED"
            : bFail.length
              ? "PARTIAL"
              : "PASSED",
        summary: base.timedOut
          ? "Timed out"
          : `${b.length - bFail.length} of ${b.length} tests pass on the original code`,
        details: [...unisolatedNote, ...bFail.map((t) => `failing before change: ${t.name}`)],
        isolation,
        durationMs: base.durationMs,
      });
      add({
        dimension: "tests_transformed",
        status: next.timedOut
          ? "FAILED"
          : !n.length
            ? "FAILED"
            : nFail.length
              ? "FAILED"
              : "PASSED",
        summary: next.timedOut
          ? "Timed out"
          : `${n.length - nFail.length} of ${n.length} tests pass on the transformed build`,
        details: [
          ...unisolatedNote,
          ...nFail.map((t) => `failing after change: ${t.name}`),
          ...(n.length ? [] : [next.stderr.slice(0, 500)]),
        ],
        isolation,
        durationMs: next.durationMs,
      });
      const bMap = new Map(b.map((t) => [t.name, t.ok]));
      const regressions = n.filter((t) => bMap.get(t.name) === true && !t.ok).map((t) => t.name);
      const vanished = b.filter((t) => !n.some((x) => x.name === t.name)).map((t) => t.name);
      const notes = uncovered.length
        ? [`No test loads: ${uncovered.join(", ")}. Their behaviour is unverified.`]
        : [];
      let status: VerificationStatus = "PASSED";
      if (regressions.length || vanished.length) status = "FAILED";
      else if (uncovered.length || bFail.length) status = "PARTIAL";
      add({
        dimension: "behaviour_comparison",
        status,
        summary:
          status === "PASSED"
            ? `Identical outcomes for ${b.length} tests; every changed file is exercised by at least one test`
            : status === "FAILED"
              ? `${regressions.length} regressions, ${vanished.length} tests missing after the change`
              : `No regressions in ${b.length} tests, but coverage is incomplete`,
        details: [
          ...regressions.map((r) => `regression: ${r}`),
          ...vanished.map((r) => `missing: ${r}`),
          ...notes,
        ],
        isolation,
      });
    }

    // 7. Secret scan of generated output.
    const secrets = changes.flatMap((c) =>
      findSecrets(c.after).map((s) => `${c.newPath}:${s.line} ${s.title}`),
    );
    add({
      dimension: "secret_scan",
      status: secrets.length ? "FAILED" : "PASSED",
      summary: secrets.length
        ? `${secrets.length} secrets carried into the output`
        : "No secrets in transformed files",
      details: secrets,
    });

    // 8. Policy checks from the standards profile.
    const violations: string[] = [];
    const warnings: string[] = [];
    for (const policy of profile.policies) {
      let hits: string[] = [];
      if (policy.id === "policy.no-implicit-any")
        hits = changes
          .filter((c) => c.untypedParameters > 0)
          .map((c) => `${c.newPath}: ${c.untypedParameters} untyped parameters`);
      if (policy.id === "policy.https-only")
        hits = changes.flatMap((c) =>
          c.after
            .split("\n")
            .flatMap((l, i) =>
              /['"`]http:\/\/(?!localhost|127\.0\.0\.1)/.test(l)
                ? [`${c.newPath}:${i + 1} plain HTTP endpoint`]
                : [],
            ),
        );
      if (policy.id === "policy.no-secrets") hits = secrets;
      (policy.severity === "block" ? violations : warnings).push(
        ...hits.map((h) => `${policy.title}: ${h}`),
      );
    }
    add({
      dimension: "policy",
      status: violations.length ? "FAILED" : warnings.length ? "PARTIAL" : "PASSED",
      summary: violations.length
        ? `${violations.length} blocking policy violations`
        : warnings.length
          ? `${warnings.length} policy warnings`
          : "All profile policies satisfied",
      details: [...violations, ...warnings.map((w) => `warning: ${w}`)],
    });

    const gatesPassed = profile.verification.requiredGates.every(
      (g) => checks.find((c) => c.dimension === g)?.status === "PASSED",
    );
    return {
      checks,
      gatesPassed,
      requiredGates: profile.verification.requiredGates,
      testCoverage: coverage,
      runner: { id: runner.id, isolated: runner.isolated },
      typescriptVersion: ts.version,
    };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listFiles(p)));
    else out.push(p);
  }
  return out;
}
