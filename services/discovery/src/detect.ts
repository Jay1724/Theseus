import type { DetectedTechnology } from "@theseus/domain";

/**
 * Technology detection (ADR 0004, spec §4.1 / §18.3): extensions, manifests and
 * dependency names. Every result carries the evidence that produced it.
 */
type Domain = DetectedTechnology["domain"];
type Kind = DetectedTechnology["kind"];

interface ExtRule {
  id: string;
  name: string;
  domain: Domain;
  exts: string[];
  legacy?: string;
}

const EXT_RULES: ExtRule[] = [
  { id: "javascript", name: "JavaScript", domain: "web", exts: [".js", ".cjs", ".mjs", ".jsx"] },
  { id: "typescript", name: "TypeScript", domain: "web", exts: [".ts", ".tsx", ".mts", ".cts"] },
  { id: "html", name: "HTML", domain: "web", exts: [".html", ".htm"] },
  { id: "css", name: "CSS", domain: "web", exts: [".css", ".scss", ".less"] },
  { id: "swift", name: "Swift", domain: "ios", exts: [".swift"] },
  {
    id: "objective-c",
    name: "Objective-C",
    domain: "ios",
    exts: [".m", ".mm", ".h"],
    legacy: "Superseded by Swift for new iOS code",
  },
  { id: "kotlin", name: "Kotlin", domain: "android", exts: [".kt", ".kts"] },
  { id: "java", name: "Java", domain: "backend", exts: [".java"] },
  { id: "csharp", name: "C#", domain: "backend", exts: [".cs"] },
  {
    id: "vbnet",
    name: "VB.NET",
    domain: "backend",
    exts: [".vb"],
    legacy: "Modern .NET work is overwhelmingly C#",
  },
  { id: "python", name: "Python", domain: "backend", exts: [".py"] },
  { id: "sql", name: "SQL", domain: "data", exts: [".sql"] },
  {
    id: "cobol",
    name: "COBOL",
    domain: "backend",
    exts: [".cbl", ".cob", ".cpy"],
    legacy: "Mainframe; analysis and planning only in this release",
  },
  { id: "graphql", name: "GraphQL schema", domain: "api", exts: [".graphql", ".gql"] },
];

interface FileRule {
  id: string;
  name: string;
  domain: Domain;
  kind: Kind;
  test: (path: string, content: string) => boolean;
}

const base = (p: string) => p.split("/").pop() ?? p;

const FILE_RULES: FileRule[] = [
  {
    id: "npm",
    name: "npm package",
    domain: "web",
    kind: "build",
    test: (p) => base(p) === "package.json",
  },
  {
    id: "maven",
    name: "Maven",
    domain: "backend",
    kind: "build",
    test: (p) => base(p) === "pom.xml",
  },
  {
    id: "gradle",
    name: "Gradle",
    domain: "android",
    kind: "build",
    test: (p) => /^build\.gradle(\.kts)?$/.test(base(p)),
  },
  {
    id: "dotnet",
    name: ".NET project",
    domain: "backend",
    kind: "build",
    test: (p) => /\.(cs|vb)proj$/.test(p),
  },
  {
    id: "cocoapods",
    name: "CocoaPods",
    domain: "ios",
    kind: "build",
    test: (p) => base(p) === "Podfile",
  },
  {
    id: "xcode",
    name: "Xcode project",
    domain: "ios",
    kind: "build",
    test: (p) => p.includes(".xcodeproj/"),
  },
  {
    id: "android-manifest",
    name: "Android manifest",
    domain: "android",
    kind: "config",
    test: (p) => base(p) === "AndroidManifest.xml",
  },
  {
    id: "android-xml-layout",
    name: "Android XML layouts",
    domain: "android",
    kind: "framework",
    test: (p) => /\/res\/layout[^/]*\/[^/]+\.xml$/.test(p),
  },
  {
    id: "python-packaging",
    name: "Python packaging",
    domain: "backend",
    kind: "build",
    test: (p) => ["requirements.txt", "pyproject.toml", "setup.py"].includes(base(p)),
  },
  {
    id: "openapi",
    name: "OpenAPI contract",
    domain: "api",
    kind: "contract",
    test: (p, c) => /\.(ya?ml|json)$/.test(p) && /^\s*["']?(openapi|swagger)["']?\s*:/m.test(c),
  },
  {
    id: "docker",
    name: "Dockerfile",
    domain: "infrastructure",
    kind: "config",
    test: (p) => /^Dockerfile(\..+)?$/.test(base(p)) || base(p) === "docker-compose.yml",
  },
  {
    id: "ci",
    name: "CI/CD pipeline",
    domain: "infrastructure",
    kind: "config",
    test: (p) =>
      p.startsWith(".github/workflows/") ||
      base(p) === ".gitlab-ci.yml" ||
      base(p) === "Jenkinsfile" ||
      base(p) === "azure-pipelines.yml",
  },
  {
    id: "kubernetes",
    name: "Kubernetes manifests",
    domain: "infrastructure",
    kind: "config",
    test: (p, c) => /\.ya?ml$/.test(p) && /^kind:\s*(Deployment|Service|Ingress)/m.test(c),
  },
  {
    id: "sql-migrations",
    name: "Database migrations",
    domain: "data",
    kind: "config",
    test: (p) => /(^|\/)(migrations?|db\/migrate|flyway|liquibase)\//i.test(p),
  },
  {
    id: "messaging",
    name: "Messaging configuration",
    domain: "integration",
    kind: "config",
    test: (_p, c) => /\b(kafka|rabbitmq|amqp|jms|ibm\s?mq)\b/i.test(c.slice(0, 20000)),
  },
];

interface DepRule {
  id: string;
  name: string;
  domain: Domain;
  kind: Kind;
  match: RegExp;
  legacy?: string;
}

/** Library and framework names found in dependency manifests or imports. */
const DEP_RULES: DepRule[] = [
  { id: "react", name: "React", domain: "web", kind: "framework", match: /^react$/ },
  { id: "angular", name: "Angular", domain: "web", kind: "framework", match: /^@angular\/core$/ },
  {
    id: "angularjs",
    name: "AngularJS",
    domain: "web",
    kind: "framework",
    match: /^angular$/,
    legacy: "AngularJS reached end of life in 2022",
  },
  {
    id: "jquery",
    name: "jQuery",
    domain: "web",
    kind: "library",
    match: /^jquery$/,
    legacy: "DOM scripting; candidate for component framework",
  },
  { id: "express", name: "Express", domain: "backend", kind: "framework", match: /^express$/ },
  {
    id: "spring",
    name: "Spring",
    domain: "backend",
    kind: "framework",
    match: /^org\.springframework/,
  },
  {
    id: "struts",
    name: "Apache Struts",
    domain: "backend",
    kind: "framework",
    match: /^(org\.apache\.)?struts/,
    legacy: "Struts 1 is end of life",
  },
  {
    id: "jetpack-compose",
    name: "Jetpack Compose",
    domain: "android",
    kind: "framework",
    match: /^androidx\.compose/,
  },
  { id: "graphql-js", name: "GraphQL", domain: "api", kind: "library", match: /^graphql$/ },
  {
    id: "aspnetcore",
    name: "ASP.NET Core",
    domain: "backend",
    kind: "framework",
    match: /^Microsoft\.AspNetCore/,
  },
];

export interface Dependency {
  name: string;
  version: string;
  ecosystem: "npm" | "maven" | "gradle" | "nuget" | "pypi";
  scope: "runtime" | "dev";
  source: string;
}

export function extractDependencies(files: Map<string, string>): Dependency[] {
  const deps: Dependency[] = [];
  for (const [path, content] of files) {
    const b = base(path);
    if (b === "package.json") {
      try {
        const pkg = JSON.parse(content) as Record<string, Record<string, string> | undefined>;
        for (const [scope, key] of [
          ["runtime", "dependencies"],
          ["dev", "devDependencies"],
        ] as const) {
          for (const [name, version] of Object.entries(pkg[key] ?? {}))
            deps.push({ name, version: String(version), ecosystem: "npm", scope, source: path });
        }
      } catch {
        /* reported as a parse diagnostic by the inventory, not fatal */
      }
    } else if (b === "pom.xml") {
      for (const m of content.matchAll(
        /<dependency>\s*<groupId>([^<]+)<\/groupId>\s*<artifactId>([^<]+)<\/artifactId>(?:\s*<version>([^<]+)<\/version>)?/g,
      ))
        deps.push({
          name: `${m[1]}:${m[2]}`,
          version: m[3] ?? "managed",
          ecosystem: "maven",
          scope: "runtime",
          source: path,
        });
    } else if (/^build\.gradle(\.kts)?$/.test(b)) {
      for (const m of content.matchAll(
        /(implementation|api|testImplementation)\s*\(?\s*["']([^:"']+):([^:"']+):([^"']+)["']/g,
      ))
        deps.push({
          name: `${m[2]}:${m[3]}`,
          version: m[4]!,
          ecosystem: "gradle",
          scope: m[1] === "testImplementation" ? "dev" : "runtime",
          source: path,
        });
    } else if (/\.(cs|vb)proj$/.test(path)) {
      for (const m of content.matchAll(
        /<PackageReference\s+Include="([^"]+)"\s+Version="([^"]+)"/g,
      ))
        deps.push({
          name: m[1]!,
          version: m[2]!,
          ecosystem: "nuget",
          scope: "runtime",
          source: path,
        });
    } else if (b === "requirements.txt") {
      for (const line of content.split("\n")) {
        const m = line.trim().match(/^([A-Za-z0-9_.-]+)\s*(?:[=<>~!]=?\s*([^\s;#]+))?/);
        if (m && !line.trim().startsWith("#"))
          deps.push({
            name: m[1]!,
            version: m[2] ?? "*",
            ecosystem: "pypi",
            scope: "runtime",
            source: path,
          });
      }
    }
  }
  return deps;
}

export function languageOf(path: string): string | undefined {
  const ext = path.slice(path.lastIndexOf(".")).toLowerCase();
  return EXT_RULES.find((r) => r.exts.includes(ext))?.id;
}

export function detectTechnologies(
  files: Map<string, string>,
  deps: Dependency[],
): DetectedTechnology[] {
  const found = new Map<string, DetectedTechnology>();
  const add = (t: Omit<DetectedTechnology, "files" | "evidence">, evidence: string) => {
    const cur = found.get(t.id) ?? { ...t, files: 0, evidence: [] };
    cur.files++;
    if (cur.evidence.length < 5) cur.evidence.push(evidence);
    found.set(t.id, cur);
  };

  for (const [path, content] of files) {
    const ext = path.slice(path.lastIndexOf(".")).toLowerCase();
    const er = EXT_RULES.find((r) => r.exts.includes(ext));
    if (er)
      add(
        {
          id: er.id,
          name: er.name,
          domain: er.domain,
          kind: "language",
          legacy: er.legacy ? { reason: er.legacy } : undefined,
        },
        `${path} (extension ${ext})`,
      );
    for (const fr of FILE_RULES)
      if (fr.test(path, content))
        add(
          { id: fr.id, name: fr.name, domain: fr.domain, kind: fr.kind },
          `${path} (${fr.name.toLowerCase()} rule)`,
        );
    // Script-tag and global usage evidence for libraries not declared in a manifest.
    if (/\.(js|html?)$/.test(ext)) {
      if (/angular\.module\s*\(/.test(content))
        add(
          {
            id: "angularjs",
            name: "AngularJS",
            domain: "web",
            kind: "framework",
            legacy: { reason: "AngularJS reached end of life in 2022" },
          },
          `${path} (angular.module call)`,
        );
      if (/\$\.(ajax|get|post)\s*\(|jQuery\s*\(/.test(content))
        add(
          {
            id: "jquery",
            name: "jQuery",
            domain: "web",
            kind: "library",
            legacy: { reason: "DOM scripting; candidate for component framework" },
          },
          `${path} (jQuery API call)`,
        );
    }
  }
  for (const d of deps) {
    for (const r of DEP_RULES) {
      const tail = d.name.includes(":") ? d.name.split(":")[0]! : d.name;
      if (r.match.test(d.name) || r.match.test(tail))
        add(
          {
            id: r.id,
            name: r.name,
            domain: r.domain,
            kind: r.kind,
            legacy: r.legacy ? { reason: r.legacy } : undefined,
          },
          `${d.source} (dependency ${d.name}@${d.version})`,
        );
    }
  }
  return [...found.values()].sort((a, b) => b.files - a.files);
}
