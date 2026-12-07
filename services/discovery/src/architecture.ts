import type { IrModule } from "@theseus/domain";
import { languageOf } from "./detect";

/**
 * Architecture map: files grouped into components, components placed in
 * platform lanes, dependencies aggregated from the code graph. Every edge keeps
 * the weakest evidence behind it, so a name-matched link never reads as observed.
 */
export type LaneId = "ios" | "android" | "web" | "api" | "backend" | "data" | "infrastructure";

export const LANES: { id: LaneId; name: string }[] = [
  { id: "ios", name: "iOS" },
  { id: "android", name: "Android" },
  { id: "web", name: "Web" },
  { id: "api", name: "APIs" },
  { id: "backend", name: "Backend" },
  { id: "data", name: "Data" },
  { id: "infrastructure", name: "Infrastructure" },
];

export interface Component {
  id: string;
  lane: LaneId;
  /** The top-level system the component belongs to (an app, a service, a repo folder). */
  system: string;
  name: string;
  dir: string;
  kind: "code" | "tests" | "contract" | "schema" | "deploy" | "pipeline" | "resources";
  files: string[];
  languages: Record<string, number>;
  types: number;
  functions: number;
  external: string[];
  legacy?: string;
  details?: string[];
}

export interface ComponentEdge {
  from: string;
  to: string;
  weight: number;
  status: "OBSERVED" | "NAME_MATCHED";
  kind: "depends" | "reads" | "deploys" | "calls" | "implements";
}

export interface Architecture {
  version: 1;
  lanes: { id: LaneId; name: string; components: string[] }[];
  components: Component[];
  edges: ComponentEdge[];
  unmapped: number;
}

const LEGACY_LANG: Record<string, string> = {
  "objective-c": "Objective-C, superseded by Swift for new iOS code",
  cobol: "COBOL on the mainframe",
  vbnet: "VB.NET, modern .NET work is mostly C#",
};
const TEST_RE =
  /(^|\/)(__tests__|tests?)\/|\.(test|spec)\.[cm]?[jt]sx?$|Tests?\.(swift|kt|java|cs)$|(^|\/)test_[^/]+\.py$/;
const dirOf = (p: string) => p.split("/").slice(0, -1).join("/");
const GENERIC_ROOTS = new Set(["src", "app", "lib", "source", "test", "tests", "spec"]);

function systemNamer(files: Map<string, string>) {
  let rootName = "Main app";
  try {
    const pkg = files.get("package.json");
    if (pkg) rootName = (JSON.parse(pkg) as { name?: string }).name ?? rootName;
  } catch {
    /* keep the default */
  }
  return (path: string, lane: LaneId): string => {
    if (lane === "api") return "Contracts";
    if (lane === "infrastructure") return "Delivery";
    const seg = path.split("/")[0]!;
    if (!path.includes("/") || GENERIC_ROOTS.has(seg)) return rootName;
    return seg;
  };
}
const base = (p: string) => p.split("/").pop() ?? p;

function isAndroid(path: string, files: Map<string, string>): boolean {
  if (/(^|\/)android(\/|$)/i.test(path)) return true;
  const parts = path.split("/");
  for (let i = parts.length - 1; i > 0; i--) {
    const dir = parts.slice(0, i).join("/");
    if (files.has(`${dir}/AndroidManifest.xml`) || files.has(`${dir}/src/main/AndroidManifest.xml`))
      return true;
    const gradle = files.get(`${dir}/build.gradle`) ?? files.get(`${dir}/build.gradle.kts`);
    if (gradle && /com\.android\.(application|library)/.test(gradle)) return true;
  }
  return false;
}

function laneFor(
  path: string,
  lang: string | undefined,
  text: string,
  files: Map<string, string>,
): LaneId | undefined {
  const b = base(path);
  if (
    /^Dockerfile/.test(b) ||
    b === "docker-compose.yml" ||
    path.startsWith(".github/workflows/") ||
    b === "Jenkinsfile" ||
    b === ".gitlab-ci.yml" ||
    b === "azure-pipelines.yml"
  )
    return "infrastructure";
  if (/\.ya?ml$/.test(b) && /^kind:\s*(Deployment|Service|Ingress)/m.test(text))
    return "infrastructure";
  if (/\.(ya?ml|json)$/.test(b) && /^\s*["']?(openapi|swagger)["']?\s*:/m.test(text)) return "api";
  if (lang === "graphql") return "api";
  if (lang === "sql") return "data";
  if (lang === "swift" || lang === "objective-c") return "ios";
  if (lang === "kotlin" || lang === "java") return isAndroid(path, files) ? "android" : "backend";
  if (lang === "csharp" || lang === "vbnet" || lang === "python" || lang === "cobol")
    return "backend";
  if (lang === "javascript" || lang === "typescript") {
    if (
      /(^|\/)(server|api|backend|services?)\//.test(path) ||
      /require\(['"]express['"]\)|from ['"]express['"]/.test(text)
    )
      return "backend";
    return "web";
  }
  if (/\/res\/(layout|values|drawable)[^/]*\//.test(path) && isAndroid(path, files))
    return "android";
  return undefined;
}

/** Folder that names the component. JVM sources use their package path. */
function componentDir(path: string, lang: string | undefined): { dir: string; label: string } {
  const dir = dirOf(path);
  if (lang === "java" || lang === "kotlin") {
    const m = dir.match(/(?:^|\/)(?:src\/(?:main|test)\/(?:java|kotlin)|src)\/(.+)$/);
    if (m) {
      const segs = m[1]!.split("/");
      return { dir, label: segs.slice(-1)[0]! };
    }
  }
  if (/\/res\/[^/]+$/.test(dir))
    return { dir: dir.replace(/\/res\/[^/]+$/, "/res"), label: "Resources" };
  return { dir, label: base(dir) || "Root" };
}

export function buildArchitecture(files: Map<string, string>, ir: IrModule[]): Architecture {
  const irByPath = new Map(ir.map((m) => [m.path, m]));
  const comps = new Map<string, Component>();
  const fileComp = new Map<string, string>();
  let unmapped = 0;

  const systemOf = systemNamer(files);
  // Pass 1: lanes and components for non-test files.
  const tests: string[] = [];
  for (const [path, text] of files) {
    const lang = irByPath.get(path)?.language ?? languageOf(path);
    const lane = laneFor(path, lang, text, files);
    if (!lane) {
      unmapped++;
      continue;
    }
    if (TEST_RE.test(path) && lane !== "infrastructure") {
      tests.push(path);
      continue;
    }
    let { dir, label } = componentDir(path, lang);
    let kind: Component["kind"] = "code";
    if (lane === "api") {
      kind = "contract";
      dir = path;
      label = text.match(/^\s*title:\s*["']?(.+?)["']?\s*$/m)?.[1] ?? base(path);
    } else if (lane === "data") kind = "schema";
    else if (lane === "infrastructure") {
      kind =
        /^Dockerfile|docker-compose|kind:/.test(base(path)) || /^kind:/m.test(text)
          ? "deploy"
          : "pipeline";
      dir = path;
      label =
        kind === "deploy"
          ? base(path) === "docker-compose.yml"
            ? "Compose stack"
            : "Container image"
          : "CI pipeline";
    } else if (label === "Resources") kind = "resources";
    const id = `${lane}:${dir}`;
    const c: Component = comps.get(id) ?? {
      id,
      lane,
      system: systemOf(path, lane),
      name: label,
      dir,
      kind,
      files: [],
      languages: {},
      types: 0,
      functions: 0,
      external: [],
    };
    c.files.push(path);
    if (lang) c.languages[lang] = (c.languages[lang] ?? 0) + 1;
    const m = irByPath.get(path);
    if (m) {
      c.types += m.symbols.filter((s) => s.kind === "class").length;
      c.functions += m.symbols.filter((s) => s.kind === "function" || s.kind === "method").length;
    }
    if (lang && LEGACY_LANG[lang]) c.legacy = LEGACY_LANG[lang];
    if (lang === "javascript" && /angular\.module\s*\(/.test(text))
      c.legacy = "AngularJS, end of life since 2022";
    else if (
      lang === "javascript" &&
      /\$\.(ajax|get|post)\s*\(|\$\(\s*document\s*\)/.test(text) &&
      !c.legacy
    )
      c.legacy = "jQuery DOM scripting";
    if (kind === "contract")
      c.details = [...text.matchAll(/^ {2}(\/[^:\s]*):/gm)].map((x) => x[1]!).slice(0, 30);
    if (kind === "schema")
      c.details = [
        ...new Set([
          ...(c.details ?? []),
          ...[
            ...text.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?([A-Za-z_][\w]*)/gi),
          ].map((x) => x[1]!),
        ]),
      ];
    comps.set(id, c);
    fileComp.set(path, id);
  }

  // Pass 2: tests join the lane of what they load, as a tests component.
  for (const path of tests) {
    const target = irByPath
      .get(path)
      ?.relations.find((r) => r.kind === "IMPORTS" && r.status !== "UNRESOLVED")
      ?.to.replace(/^.*?:/, "")
      .replace(/#module$/, "");
    const targetLane = target ? comps.get(fileComp.get(target) ?? "")?.lane : undefined;
    const lane: LaneId =
      targetLane ??
      laneFor(
        path,
        irByPath.get(path)?.language ?? languageOf(path),
        files.get(path) ?? "",
        files,
      ) ??
      "web";
    const dir = dirOf(path);
    const id = `${lane}:${dir}`;
    const lang = irByPath.get(path)?.language ?? languageOf(path);
    const targetSystem = target ? comps.get(fileComp.get(target) ?? "")?.system : undefined;
    const c: Component = comps.get(id) ?? {
      id,
      lane,
      system: targetSystem ?? systemOf(path, lane),
      name: /^(tests?|__tests__|spec)$/.test(base(dir)) ? "Tests" : `${base(dir) || "Root"} tests`,
      dir,
      kind: "tests",
      files: [],
      languages: {},
      types: 0,
      functions: 0,
      external: [],
    };
    c.files.push(path);
    if (lang) c.languages[lang] = (c.languages[lang] ?? 0) + 1;
    comps.set(id, c);
    fileComp.set(path, id);
  }

  // A component at the root of its system is named for what it holds.
  for (const c of comps.values())
    if (c.dir === c.system && c.kind === "code")
      c.name = Object.keys(c.languages).every((l) => l === "cobol")
        ? "Mainframe programs"
        : `${c.name} root`;
  // Disambiguate duplicate names inside a system with the parent folder.
  const all = [...comps.values()];
  for (const c of all)
    if (
      c.kind !== "deploy" &&
      all.some(
        (o) =>
          o !== c &&
          o.lane === c.lane &&
          o.system === c.system &&
          o.name.toLowerCase() === c.name.toLowerCase(),
      )
    )
      c.name = c.dir.split("/").slice(-2).join("/");

  // Edges from the code graph.
  const edges = new Map<string, ComponentEdge>();
  const addEdge = (
    from: string,
    to: string,
    status: ComponentEdge["status"],
    kind: ComponentEdge["kind"],
  ) => {
    if (from === to) return;
    const key = `${from}→${to}→${kind}`;
    const e = edges.get(key) ?? { from, to, weight: 0, status, kind };
    e.weight++;
    if (status === "NAME_MATCHED") e.status = "NAME_MATCHED";
    edges.set(key, e);
  };
  for (const m of ir) {
    const from = fileComp.get(m.path);
    if (!from) continue;
    const c = comps.get(from)!;
    for (const r of m.relations) {
      if (r.kind === "IMPORTS" && (r.status === "OBSERVED" || r.status === "NAME_MATCHED")) {
        const to = fileComp.get(r.to.replace(/^.*?:/, "").replace(/#module$/, ""));
        if (to) addEdge(from, to, r.status, "depends");
      }
      if (r.kind === "DEPENDS_ON") {
        const pkg = r.to.replace(/^pkg:/, "");
        if (!c.external.includes(pkg)) c.external.push(pkg);
      }
    }
  }
  // Code that names a table in SQL reads or writes it (matched by name).
  const tables = new Map<string, string>();
  for (const c of comps.values())
    if (c.kind === "schema") for (const t of c.details ?? []) tables.set(t.toLowerCase(), c.id);
  if (tables.size)
    for (const [path, text] of files) {
      const from = fileComp.get(path);
      const c = from ? comps.get(from) : undefined;
      if (!c || c.kind === "schema" || c.lane === "data") continue;
      for (const m of text.matchAll(/\b(?:FROM|INTO|UPDATE|JOIN)\s+["`]?([A-Za-z_]\w*)/g)) {
        const to = tables.get(m[1]!.toLowerCase());
        if (to) addEdge(c.id, to, "NAME_MATCHED", "reads");
      }
    }
  // Code that calls or serves an endpoint declared in an API contract (matched by path).
  const endpoints: { path: string; comp: string }[] = [];
  for (const c of comps.values())
    if (c.kind === "contract")
      for (const e of c.details ?? []) endpoints.push({ path: e, comp: c.id });
  if (endpoints.length)
    for (const [file, text] of files) {
      const from = fileComp.get(file);
      const c = from ? comps.get(from) : undefined;
      if (!c || c.kind === "contract" || c.kind === "tests") continue;
      for (const ep of endpoints) {
        const esc = ep.path
          .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
          .replace(/\\\{[^/]+\\\}/g, "[^/'\"]+");
        const serves = new RegExp(
          `\\b(?:app|router|server|routes?)\\.(get|post|put|patch|delete)\\(\\s*['"\`]${esc}['"\`]|Mapping\\(\\s*(value\\s*=\\s*)?"${esc}"|\\[(Http\\w+|Route)\\("${esc.replace(/^\//, "/?")}"`,
          "i",
        );
        const calls = new RegExp(`['"\`][^'"\`]*${esc}(['"\`?]|$)`);
        if (serves.test(text)) addEdge(c.id, ep.comp, "NAME_MATCHED", "implements");
        else if (calls.test(text)) addEdge(c.id, ep.comp, "NAME_MATCHED", "calls");
      }
    }
  // Deployment files that name a source path deploy that component.
  for (const c of comps.values())
    if (c.kind === "deploy")
      for (const [p, id] of fileComp)
        if (id !== c.id && (files.get(c.files[0]!) ?? "").includes(p))
          addEdge(c.id, id, "OBSERVED", "deploys");

  for (const c of comps.values()) c.external.sort();
  const components = [...comps.values()].sort(
    (a, b) =>
      a.system.localeCompare(b.system) ||
      (a.kind === "tests" ? 1 : 0) - (b.kind === "tests" ? 1 : 0) ||
      a.name.localeCompare(b.name),
  );
  return {
    version: 1,
    lanes: LANES.map((l) => ({
      ...l,
      components: components.filter((c) => c.lane === l.id).map((c) => c.id),
    })).filter((l) => l.components.length),
    components,
    edges: [...edges.values()],
    unmapped,
  };
}

/** Which component a path belongs to, including paths that no longer exist (best folder match). */
export function componentForPath(arch: Architecture, path: string): string | undefined {
  for (const c of arch.components) if (c.files.includes(path)) return c.id;
  let best: Component | undefined;
  for (const c of arch.components)
    if (
      (c.kind === "code" || c.kind === "tests" || c.kind === "resources") &&
      path.startsWith(c.dir + "/") &&
      (!best || c.dir.length > best.dir.length)
    )
      best = c;
  return best?.id;
}

/** The system a path belongs to, for files outside any component (build files, docs). */
export function systemForPath(arch: Architecture, path: string): string {
  const id = componentForPath(arch, path);
  if (id) return arch.components.find((c) => c.id === id)!.system;
  const seg = path.split("/")[0]!;
  const known = arch.components.find(
    (c) => c.system === seg || c.dir === seg || c.dir.startsWith(seg + "/"),
  );
  return known?.system ?? "Repository root";
}
