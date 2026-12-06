import { ENGINE_VERSION } from "@theseus/domain";
import type { ModelGateway } from "@theseus/model-providers";
import { PACK, analyse, transform, type FileTransform } from "@theseus/pack-js-to-ts";
import type { StandardsProfile } from "@theseus/standards";
import { testCoverage } from "@theseus/verification";

export { PACK };
export type { FileTransform };

/** Behaviours spec §13 says must be protected in payment and account code. */
const BANKING_SIGNALS: [RegExp, string][] = [
  [/\b(available|balance)\b/i, "balance checks"],
  [/\blimit/i, "transaction limits"],
  [/idempoten/i, "idempotency"],
  [/\bfraud/i, "fraud controls"],
  [/\b(auth|token|session|password)/i, "authentication"],
  [/\b(interest|rate)\b/i, "interest calculation"],
  [/\b(kyc|fica|eligib)/i, "eligibility / KYC"],
  [/\b(status|state)\s*[:=]\s*['"][A-Z_]+['"]/, "transaction state"],
];

export interface PlanFile {
  path: string;
  newPath: string;
  status: FileTransform["status"];
  reason?: string;
  recipes: FileTransform["recipes"];
  manual: FileTransform["manual"];
  untypedParameters: number;
  bankingBehaviours: string[];
  importedBy: string[];
  coveredBy: string[];
}

export interface TransformationPlan {
  mode: "cross-language";
  pack: { id: string; version: string; limitations: readonly string[] };
  profile: { id: string; version: string; name: string };
  engineVersion: string;
  files: PlanFile[];
  risks: { level: "high" | "medium" | "low"; text: string }[];
  validationSteps: string[];
  aiStep: string;
}

function importers(files: Map<string, string>, target: string): string[] {
  const base = target
    .replace(/\.(c|m)?js$/, "")
    .split("/")
    .pop()!;
  const out: string[] = [];
  for (const [p, text] of files) {
    if (p === target || !/\.(c|m)?(j|t)sx?$/.test(p)) continue;
    if (
      new RegExp(
        `(require\\(|from\\s+)['"][./]+[^'"]*\\b${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\.js)?['"]`,
      ).test(text)
    )
      out.push(p);
  }
  return out;
}

export function createPlan(
  files: Map<string, string>,
  selected: string[],
  profile: StandardsProfile,
  gatewayDescription: string,
): TransformationPlan {
  const coverage = testCoverage(files, selected);
  const planFiles: PlanFile[] = selected.map((path) => {
    const text = files.get(path);
    if (text === undefined) throw new Error(`Not in snapshot: ${path}`);
    const r = analyse(path, text);
    return {
      path,
      newPath: r.newPath,
      status: r.status,
      reason: r.reason,
      recipes: r.recipes,
      manual: r.manual,
      untypedParameters: r.untypedParameters,
      bankingBehaviours: [
        ...new Set(BANKING_SIGNALS.filter(([re]) => re.test(text)).map(([, label]) => label)),
      ],
      importedBy: importers(files, path),
      coveredBy: coverage.filter((c) => c.covers.includes(path)).map((c) => c.test),
    };
  });

  const risks: TransformationPlan["risks"] = [];
  for (const f of planFiles) {
    if (f.status !== "transformed")
      risks.push({ level: "medium", text: `${f.path} will not be transformed: ${f.reason}` });
    if (f.status === "transformed" && f.bankingBehaviours.length && !f.coveredBy.length)
      risks.push({
        level: "high",
        text: `${f.path} touches ${f.bankingBehaviours.join(", ")} and no test loads it. Behaviour preservation cannot be shown.`,
      });
    else if (f.status === "transformed" && f.bankingBehaviours.length)
      risks.push({
        level: "medium",
        text: `${f.path} touches ${f.bankingBehaviours.join(", ")}; covered by ${f.coveredBy.join(", ")}`,
      });
    if (f.manual.length)
      risks.push({
        level: "low",
        text: `${f.path}: ${f.manual.length} items left for manual follow-up`,
      });
    if (f.status === "transformed" && f.untypedParameters)
      risks.push({
        level: "low",
        text: `${f.path}: ${f.untypedParameters} parameters stay untyped after deterministic recipes`,
      });
  }

  return {
    mode: "cross-language",
    pack: { id: PACK.id, version: PACK.version, limitations: PACK.limitations },
    profile: { id: profile.id, version: profile.version, name: profile.name },
    engineVersion: ENGINE_VERSION,
    files: planFiles,
    risks,
    validationSteps: [
      "Syntax: each output parses as TypeScript",
      `Type check: tsc under profile ${profile.id}@${profile.version}`,
      "Build: JavaScript is emitted for every transformed file",
      "Baseline tests on the original snapshot",
      "Same tests on the transformed build",
      "Behavioural comparison of per-test outcomes",
      "Secret scan of every output file",
      "Standards policy checks",
      `Required to pass before approval: ${profile.verification.requiredGates.join(", ")}`,
    ],
    aiStep:
      gatewayDescription === "none"
        ? "Not run: no model provider configured. Deterministic recipes only."
        : `Untyped parameters will be sent (secrets redacted) to ${gatewayDescription}; suggestions are schema-validated and marked AI-inferred.`,
  };
}

export async function executePlan(
  files: Map<string, string>,
  plan: TransformationPlan,
  gateway: ModelGateway,
): Promise<FileTransform[]> {
  const out: FileTransform[] = [];
  for (const f of plan.files) {
    if (f.status !== "transformed") continue;
    out.push(await transform(f.path, files.get(f.path)!, gateway));
  }
  return out;
}
