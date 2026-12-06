/**
 * Standards profiles (spec §5). Versioned, organisation-configurable. The
 * profiles below are starting points for review, not the bank's approved
 * standards. A profile is immutable once published: changes get a new version.
 */
export interface StandardsProfile {
  id: string;
  version: string;
  name: string;
  description: string;
  status: "draft" | "approved";
  languages: { id: string; minVersion: string }[];
  typescript?: {
    compilerOptions: Record<string, unknown>;
  };
  policies: Policy[];
  verification: {
    /** Dimensions that must be PASSED before changes can be approved. */
    requiredGates: string[];
    /** Run repository tests only inside an isolated runner. */
    requireIsolationForTests: boolean;
  };
}

export interface Policy {
  id: string;
  title: string;
  severity: "block" | "warn";
  description: string;
}

export const PROFILES: StandardsProfile[] = [
  {
    id: "web-typescript-baseline",
    version: "1.0.0",
    name: "Web TypeScript baseline",
    description:
      "First step for JavaScript estates: TypeScript with strict null checks, implicit any reported as a warning so files can migrate incrementally.",
    status: "draft",
    languages: [{ id: "typescript", minVersion: "5.9" }],
    typescript: {
      compilerOptions: {
        target: "ES2022",
        module: "commonjs",
        moduleResolution: "node10",
        strict: true,
        noImplicitAny: false,
        esModuleInterop: true,
        skipLibCheck: true,
        allowJs: true,
        checkJs: false,
        types: [],
      },
    },
    policies: [
      {
        id: "policy.no-secrets",
        title: "No secrets in source",
        severity: "block",
        description: "Credentials come from a vault or configuration, never source.",
      },
      {
        id: "policy.no-implicit-any",
        title: "Parameters are typed",
        severity: "warn",
        description: "Untyped parameters are reported for follow-up.",
      },
      {
        id: "policy.https-only",
        title: "HTTPS endpoints only",
        severity: "warn",
        description: "Plain http:// endpoints are reported.",
      },
    ],
    verification: {
      requiredGates: ["syntax", "typecheck", "build", "secret_scan"],
      requireIsolationForTests: true,
    },
  },
  {
    id: "web-typescript-strict",
    version: "1.0.0",
    name: "Web TypeScript strict",
    description: "Target state: full strict mode, every parameter typed.",
    status: "draft",
    languages: [{ id: "typescript", minVersion: "5.9" }],
    typescript: {
      compilerOptions: {
        target: "ES2022",
        module: "commonjs",
        moduleResolution: "node10",
        strict: true,
        noImplicitAny: true,
        esModuleInterop: true,
        skipLibCheck: true,
        allowJs: true,
        checkJs: false,
        types: [],
      },
    },
    policies: [
      {
        id: "policy.no-secrets",
        title: "No secrets in source",
        severity: "block",
        description: "Credentials come from a vault or configuration, never source.",
      },
      {
        id: "policy.no-implicit-any",
        title: "Parameters are typed",
        severity: "block",
        description: "Every parameter has a type.",
      },
      {
        id: "policy.https-only",
        title: "HTTPS endpoints only",
        severity: "block",
        description: "Plain http:// endpoints are not allowed.",
      },
    ],
    verification: {
      requiredGates: ["syntax", "typecheck", "build", "secret_scan", "policy"],
      requireIsolationForTests: true,
    },
  },
];

export function getProfile(id: string, version?: string): StandardsProfile | undefined {
  return PROFILES.find((p) => p.id === id && (!version || p.version === version));
}
