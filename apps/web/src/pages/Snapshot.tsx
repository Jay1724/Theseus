import { useState } from "react";
import { post } from "../api";
import { useApi, when } from "../hooks";
import type { User } from "../main";

const DOMAINS: [string, string][] = [
  ["web", "Web"],
  ["backend", "Backend"],
  ["ios", "iOS"],
  ["android", "Android"],
  ["api", "APIs"],
  ["data", "Data"],
  ["integration", "Integration"],
  ["infrastructure", "Infrastructure"],
];

export function SnapshotPage({ id, user }: { id: string; user: User }) {
  const { data: s, error } = useApi<any>(
    `/repository-snapshots/${id}`,
    (d) => d.discovery_status === "QUEUED" || d.discovery_status === "RUNNING",
  );
  const [tab, setTab] = useState("overview");
  if (error) return <div className="banner err">{error}</div>;
  if (!s) return null;
  const r = s.report?.summary;
  return (
    <>
      <div>
        <a href={`#project/${s.project_id}`} className="small mute">
          Project
        </a>
        <h1>Code intelligence</h1>
        <p className="mute small mono" style={{ margin: "6px 0 0" }}>
          {s.content_id} · {s.file_count} files · {s.source_name} · {when(s.created_at)}
        </p>
      </div>
      {!r ? (
        <div className="banner">
          {s.discovery_status === "FAILED"
            ? `Analysis failed: ${s.discovery_error}`
            : "Analysing snapshot…"}
        </div>
      ) : (
        <>
          {!s.report.complete && (
            <div className="banner">
              Analysis is incomplete: at least one important stage did not pass. See stages below.
            </div>
          )}
          <div className="tabs" role="tablist">
            {["overview", "coverage", "findings", "dependencies", "graph", "transform"].map((t) => (
              <button
                key={t}
                className={tab === t ? "on" : ""}
                onClick={() => setTab(t)}
                role="tab"
                aria-selected={tab === t}
              >
                {t === "transform" ? "Plan a transformation" : t[0]!.toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>
          {tab === "overview" && <Overview r={r} analyzer={s.report.analyzer} />}
          {tab === "coverage" && <Coverage r={r} excluded={s.excluded} />}
          {tab === "findings" && <Findings findings={s.findings} />}
          {tab === "dependencies" && <Deps deps={s.dependencies} />}
          {tab === "graph" && <Graph id={id} />}
          {tab === "transform" && <Plan id={id} r={r} user={user} />}
        </>
      )}
    </>
  );
}

function Overview({ r, analyzer }: { r: any; analyzer: string }) {
  const c = r.counts;
  return (
    <>
      <div className="grid">
        <div className="panel stat">
          <span>Files</span>
          <b>{c.files}</b>
          <span>in snapshot</span>
        </div>
        <div className="panel stat">
          <span>Parsed</span>
          <b>{r.coverage.filter((x: any) => x.status === "parsed").length}</b>
          <span>by {analyzer}</span>
        </div>
        <div className="panel stat">
          <span>Graph</span>
          <b>{c.symbols}</b>
          <span>symbols · {c.relations} relations</span>
        </div>
        <div className="panel stat">
          <span>Findings</span>
          <b>{c.findings.high}</b>
          <span>
            high · {c.findings.medium} medium · {c.findings.low} low
          </span>
        </div>
      </div>
      <div className="panel">
        <h2>Pipeline stages</h2>
        {r.stages.map((st: any) => (
          <div key={st.id} className="row">
            <span className={`chip ${st.status}`}>{st.status}</span>
            <b style={{ minWidth: 120 }}>{st.id}</b>
            <span className="mute">{st.summary}</span>
          </div>
        ))}
      </div>
      <div className="grid">
        {DOMAINS.map(([d, label]) => {
          const ts = r.technologies.filter((t: any) => t.domain === d);
          if (!ts.length) return null;
          return (
            <div className="panel" key={d}>
              <h3>{label}</h3>
              {ts.map((t: any) => (
                <div key={t.id} title={t.evidence.join("\n")}>
                  <div className="row between">
                    <b>{t.name}</b>
                    <span className="row" style={{ gap: 6 }}>
                      {t.legacy && <span className="chip legacy">legacy</span>}
                      <span className="chip">{t.kind}</span>
                    </span>
                  </div>
                  <div className="small mute">
                    {t.files} {t.files === 1 ? "signal" : "signals"}
                    {t.legacy ? ` · ${t.legacy.reason}` : ""}
                  </div>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </>
  );
}

function Coverage({ r, excluded }: { r: any; excluded: any[] }) {
  return (
    <div className="panel scroll">
      <p className="mute small" style={{ margin: 0 }}>
        "Detected, not parsed" means Theseus knows the language but has no parser adapter for it
        yet. Nothing is claimed about those files beyond detection.
      </p>
      <table>
        <thead>
          <tr>
            <th>File</th>
            <th>Language</th>
            <th>Status</th>
            <th>Adapter / note</th>
          </tr>
        </thead>
        <tbody>
          {r.coverage.map((c: any) => (
            <tr key={c.path}>
              <td className="mono">{c.path}</td>
              <td>{c.language ?? "—"}</td>
              <td>
                <span className={`chip ${c.status}`}>{c.status.replace(/_/g, " ")}</span>
              </td>
              <td className="small mute">{c.note ?? c.adapter ?? ""}</td>
            </tr>
          ))}
          {excluded.map((e: any) => (
            <tr key={e.path}>
              <td className="mono">{e.path}</td>
              <td>—</td>
              <td>
                <span className="chip">excluded</span>
              </td>
              <td className="small mute">{e.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Findings({ findings }: { findings: any[] }) {
  const [cat, setCat] = useState("all");
  const list = findings.filter((f) => cat === "all" || f.category === cat);
  return (
    <div className="panel scroll">
      <div className="row">
        {["all", "security", "deprecation", "debt"].map((c) => (
          <button key={c} className={cat === c ? "pri" : ""} onClick={() => setCat(c)}>
            {c} ({c === "all" ? findings.length : findings.filter((f) => f.category === c).length})
          </button>
        ))}
      </div>
      <p className="small mute" style={{ margin: 0 }}>
        Snippets are redacted before storage: detected secrets never reach the database, logs or a
        model.
      </p>
      <table>
        <thead>
          <tr>
            <th>Severity</th>
            <th>Finding</th>
            <th>Location</th>
            <th>Fix</th>
          </tr>
        </thead>
        <tbody>
          {list.map((f, i) => (
            <tr key={i}>
              <td>
                <span className={`chip ${f.severity}`}>{f.severity}</span>
              </td>
              <td>
                <b>{f.title}</b>
                <div className="mono small mute">{f.snippet}</div>
              </td>
              <td className="mono small">
                {f.path}:{f.line}
              </td>
              <td className="small">{f.remediation}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Deps({ deps }: { deps: any[] }) {
  return (
    <div className="panel scroll">
      <table>
        <thead>
          <tr>
            <th>Package</th>
            <th>Version</th>
            <th>Ecosystem</th>
            <th>Scope</th>
            <th>Declared in</th>
          </tr>
        </thead>
        <tbody>
          {deps.map((d, i) => (
            <tr key={i}>
              <td className="mono">{d.name}</td>
              <td className="mono">{d.version}</td>
              <td>{d.ecosystem}</td>
              <td>{d.scope}</td>
              <td className="mono small">{d.source}</td>
            </tr>
          ))}
          {!deps.length && (
            <tr>
              <td colSpan={5} className="mute">
                No dependency manifests found.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function Graph({ id }: { id: string }) {
  const { data } = useApi<any>(`/repository-snapshots/${id}/graph`);
  if (!data) return null;
  const short = (s: string) => s.replace(/^.*?:/, "").replace(/#module$/, "");
  const byPath: Record<string, any[]> = {};
  for (const s of data.symbols) (byPath[s.path] ??= []).push(s);
  return (
    <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))" }}>
      <div className="panel scroll">
        <h2>Module dependencies</h2>
        <p className="small mute" style={{ margin: 0 }}>
          Observed from source. Unresolved imports are shown as such, never guessed.
        </p>
        <table>
          <thead>
            <tr>
              <th>From</th>
              <th>Relation</th>
              <th>To</th>
            </tr>
          </thead>
          <tbody>
            {data.edges.map((e: any, i: number) => (
              <tr key={i}>
                <td className="mono small">
                  {e.path}:{e.line}
                </td>
                <td>
                  <span className={`chip ${e.status === "OBSERVED" ? "" : "PARTIAL"}`}>
                    {e.kind}
                  </span>
                </td>
                <td className="mono small">
                  {short(e.to_id)}{" "}
                  {e.status !== "OBSERVED" && <span className="chip PARTIAL">{e.status}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="panel scroll">
        <h2>Symbols</h2>
        {Object.entries(byPath).map(([p, syms]) => (
          <details key={p}>
            <summary className="mono small">
              {p} ({syms.length})
            </summary>
            <ul className="small" style={{ margin: "6px 0" }}>
              {syms.map((s, i) => (
                <li key={i}>
                  <span className="chip">{s.kind}</span> <span className="mono">{s.name}</span>{" "}
                  <span className="mute">line {s.start_line}</span>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
    </div>
  );
}

function Plan({ id, r, user }: { id: string; r: any; user: User }) {
  const { data: profiles } = useApi<any[]>("/standards-profiles");
  const [picked, setPicked] = useState<string[]>([]);
  const [profile, setProfile] = useState("web-typescript-baseline");
  const [err, setErr] = useState("");
  const canPlan = user.roles.some((x) => x === "engineer" || x === "admin");
  const toggle = (p: string) =>
    setPicked((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]));
  return (
    <div className="panel">
      <h2>JavaScript → TypeScript (pack javascript-to-typescript@0.1.0)</h2>
      <p className="mute small" style={{ margin: 0 }}>
        Pick a bounded set of files. Theseus plans the change, a second person approves the plan,
        then the change is transformed and verified before anyone can approve it.
      </p>
      {!r.candidates.length && (
        <div className="banner">No candidates: this snapshot has no parsed JavaScript modules.</div>
      )}
      {r.candidates.map((c: any) => (
        <label key={c.path} className="row" style={{ gap: 10 }}>
          <input
            type="checkbox"
            checked={picked.includes(c.path)}
            onChange={() => toggle(c.path)}
            style={{ minHeight: 0, width: 18, height: 18 }}
          />
          <span className="mono">{c.path}</span>
        </label>
      ))}
      <div className="row">
        <label className="small mute" htmlFor="prof">
          Standards profile
        </label>
        <select id="prof" value={profile} onChange={(e) => setProfile(e.target.value)}>
          {profiles?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.id}@{p.version}, {p.status})
            </option>
          ))}
        </select>
      </div>
      {profiles && (
        <p className="small mute" style={{ margin: 0 }}>
          {profiles.find((p) => p.id === profile)?.description}
        </p>
      )}
      {err && <div className="banner err">{err}</div>}
      <div className="row">
        <button
          className="pri"
          disabled={!canPlan || !picked.length}
          onClick={async () => {
            setErr("");
            try {
              const j = await post("/transformation-plans", {
                snapshotId: id,
                files: picked,
                profileId: profile,
              });
              location.hash = `job/${j.id}`;
            } catch (e) {
              setErr((e as Error).message);
            }
          }}
        >
          Create plan
        </button>
        {!canPlan && <span className="small mute">Your role cannot create plans.</span>}
      </div>
    </div>
  );
}
