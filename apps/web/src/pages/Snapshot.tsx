import { useState } from "react";
import { post } from "../api";
import { useApi, when } from "../hooks";
import type { User } from "../main";
import { Failed, Head, Loading, Segmented, Tag, words } from "../ui";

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
type Tab = "overview" | "coverage" | "findings" | "dependencies" | "graph" | "plan";

export function SnapshotPage({ id, user }: { id: string; user: User }) {
  const {
    data: s,
    error,
    reload,
  } = useApi<any>(
    `/repository-snapshots/${id}`,
    (d) => d.discovery_status === "QUEUED" || d.discovery_status === "RUNNING",
  );
  const [tab, setTab] = useState<Tab>("overview");
  if (error) return <Failed message={`This snapshot didn't load: ${error}`} retry={reload} />;
  if (!s) return <Loading label="Loading snapshot" />;
  const r = s.report?.summary;
  return (
    <>
      <Head
        crumb={<a href={`#project/${s.project_id}`}>Project</a>}
        title={s.source_name}
        meta={[
          <span className="mono" key="c">
            {s.content_id}
          </span>,
          `${s.file_count} files`,
          `Uploaded ${when(s.created_at)}`,
        ]}
      />
      {!r ? (
        s.discovery_status === "FAILED" ? (
          <Failed
            message={`Analysis failed: ${s.discovery_error}. Upload the archive again; if it fails twice, check that it is a plain .zip of source code.`}
          />
        ) : (
          <Loading label="Analysing snapshot" />
        )
      ) : (
        <>
          {!s.report.complete && (
            <div className="notice">
              Analysis is incomplete: at least one important stage didn&rsquo;t pass. The stages
              below say which.
            </div>
          )}
          <Segmented<Tab>
            label="Snapshot views"
            value={tab}
            onChange={setTab}
            options={[
              ["overview", "Overview"],
              ["coverage", "Coverage"],
              ["findings", `Findings ${s.findings.length}`],
              ["dependencies", "Dependencies"],
              ["graph", "Graph"],
              ["plan", "Plan a change"],
            ]}
          />
          {tab === "overview" && <Overview r={r} analyzer={s.report.analyzer} />}
          {tab === "coverage" && <Coverage r={r} excluded={s.excluded} />}
          {tab === "findings" && <Findings findings={s.findings} />}
          {tab === "dependencies" && <Deps deps={s.dependencies} />}
          {tab === "graph" && <Graph id={id} />}
          {tab === "plan" && <Plan id={id} r={r} user={user} />}
        </>
      )}
    </>
  );
}

function Overview({ r, analyzer }: { r: any; analyzer: string }) {
  const c = r.counts;
  const parsed = r.coverage.filter((x: any) => x.status === "parsed").length;
  return (
    <>
      <section className="group flush" aria-label="Summary">
        <div className="figures">
          <div className="figure">
            <b>{c.files}</b>
            <span>Files</span>
          </div>
          <div className="figure">
            <b>{parsed}</b>
            <span>Parsed by {analyzer}</span>
          </div>
          <div className="figure">
            <b>{c.symbols}</b>
            <span>Symbols, {c.relations} relations</span>
          </div>
          <div className="figure">
            <b>{c.findings.high}</b>
            <span>High findings, {c.findings.medium} medium</span>
          </div>
        </div>
      </section>
      <section className="group flush" aria-labelledby="stages">
        <div className="group-title" style={{ padding: "var(--s4) var(--s5) var(--s2)" }}>
          <h2 id="stages">Pipeline</h2>
        </div>
        <ul className="list">
          {r.stages.map((st: any) => (
            <li key={st.id}>
              <b style={{ minWidth: 130 }}>{words(st.id)}</b>
              <span className="grow mute small">{st.summary}</span>
              <Tag s={st.status} />
            </li>
          ))}
        </ul>
      </section>
      <div className="cols">
        {DOMAINS.map(([d, label]) => {
          const ts = r.technologies.filter((t: any) => t.domain === d);
          if (!ts.length) return null;
          return (
            <section className="group flush" key={d} aria-label={label}>
              <div className="group-title" style={{ padding: "var(--s4) var(--s5) var(--s2)" }}>
                <h2>{label}</h2>
              </div>
              <ul className="list">
                {ts.map((t: any) => (
                  <li
                    key={t.id}
                    title={t.evidence.join("\n")}
                    style={{ flexDirection: "column", gap: "var(--s1)" }}
                  >
                    <span className="row spread" style={{ width: "100%" }}>
                      <b>{t.name}</b>
                      {t.legacy ? (
                        <Tag s="legacy">Legacy</Tag>
                      ) : (
                        <span className="mute small">{words(t.kind)}</span>
                      )}
                    </span>
                    {t.legacy && <span className="small mute">{t.legacy.reason}</span>}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}

function Coverage({ r, excluded }: { r: any; excluded: any[] }) {
  return (
    <section className="group flush">
      <p className="mute small" style={{ padding: "var(--s4) var(--s5) 0" }}>
        Detected, not parsed means Theseus knows the language but has no parser for it yet. Nothing
        more is claimed about those files.
      </p>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>File</th>
              <th>Language</th>
              <th>Status</th>
              <th>Note</th>
            </tr>
          </thead>
          <tbody>
            {r.coverage.map((c: any) => (
              <tr key={c.path}>
                <td className="mono">{c.path}</td>
                <td>{c.language ?? "Unknown"}</td>
                <td>
                  <Tag s={c.status} />
                </td>
                <td className="small mute">{c.note ?? c.adapter ?? ""}</td>
              </tr>
            ))}
            {excluded.map((e: any) => (
              <tr key={e.path}>
                <td className="mono">{e.path}</td>
                <td>Unknown</td>
                <td>
                  <Tag s="excluded">Left out</Tag>
                </td>
                <td className="small mute">{e.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type Cat = "all" | "security" | "deprecation" | "debt";
function Findings({ findings }: { findings: any[] }) {
  const [cat, setCat] = useState<Cat>("all");
  const list = findings.filter((f) => cat === "all" || f.category === cat);
  const n = (c: string) => findings.filter((f) => f.category === c).length;
  return (
    <>
      <Segmented<Cat>
        label="Finding categories"
        value={cat}
        onChange={setCat}
        options={[
          ["all", `All ${findings.length}`],
          ["security", `Security ${n("security")}`],
          ["deprecation", `Deprecated ${n("deprecation")}`],
          ["debt", `Debt ${n("debt")}`],
        ]}
      />
      <section className="group flush">
        <p className="small mute" style={{ padding: "var(--s4) var(--s5) 0" }}>
          Secrets are redacted before anything is stored, shown or sent to a model.
        </p>
        {list.length === 0 ? (
          <p className="mute" style={{ padding: "var(--s4) var(--s5)" }}>
            Nothing in this category.
          </p>
        ) : (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Severity</th>
                  <th>Finding</th>
                  <th>Where</th>
                  <th>Fix</th>
                </tr>
              </thead>
              <tbody>
                {list.map((f, i) => (
                  <tr key={i}>
                    <td>
                      <Tag s={f.severity} />
                    </td>
                    <td>
                      <b>{f.title}</b>
                      {f.snippet && <div className="mono small mute">{f.snippet}</div>}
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
        )}
      </section>
    </>
  );
}

function Deps({ deps }: { deps: any[] }) {
  return (
    <section className="group flush scroll">
      {deps.length === 0 ? (
        <p className="mute" style={{ padding: "var(--s4) var(--s5)" }}>
          No dependency manifests in this snapshot.
        </p>
      ) : (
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
                <td>{words(d.scope)}</td>
                <td className="mono small">{d.source}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Graph({ id }: { id: string }) {
  const { data, error, reload } = useApi<any>(`/repository-snapshots/${id}/graph`);
  if (error) return <Failed message={`The graph didn't load: ${error}`} retry={reload} />;
  if (!data) return <Loading label="Loading graph" />;
  const short = (s: string) => s.replace(/^.*?:/, "").replace(/#module$/, "");
  const byPath: Record<string, any[]> = {};
  for (const s of data.symbols) (byPath[s.path] ??= []).push(s);
  return (
    <div className="cols">
      <section className="group flush">
        <div className="group-title" style={{ padding: "var(--s4) var(--s5) var(--s2)" }}>
          <h2>Module dependencies</h2>
          <span className="small mute">Observed from source</span>
        </div>
        <div className="scroll">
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
                  <td className="small">{e.kind === "IMPORTS" ? "Imports" : "Depends on"}</td>
                  <td className="mono small">
                    {short(e.to_id)} {e.status !== "OBSERVED" && <Tag s="PARTIAL">Unresolved</Tag>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="group">
        <h2>Symbols</h2>
        {Object.entries(byPath).map(([p, syms]) => (
          <details key={p}>
            <summary className="mono small">
              {p} ({syms.length})
            </summary>
            <ul className="small" style={{ margin: "var(--s2) 0" }}>
              {syms.map((s, i) => (
                <li key={i}>
                  <span className="mono">{s.name}</span>{" "}
                  <span className="mute">
                    {s.kind}, line {s.start_line}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </section>
    </div>
  );
}

function Plan({ id, r, user }: { id: string; r: any; user: User }) {
  const { data: profiles } = useApi<any[]>("/standards-profiles");
  const [picked, setPicked] = useState<string[]>([]);
  const [profile, setProfile] = useState("web-typescript-baseline");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const canPlan = user.roles.some((x) => x === "engineer" || x === "admin");
  const toggle = (p: string) =>
    setPicked((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]));
  return (
    <section className="group">
      <div className="head">
        <h2>JavaScript to TypeScript</h2>
        <p className="mute small">
          Pick a small set of files. Theseus plans the change, someone else approves the plan, then
          it&rsquo;s transformed and verified before anyone can approve the result.
        </p>
      </div>
      {!r.candidates.length ? (
        <div className="notice">
          No JavaScript modules in this snapshot could be parsed, so there is nothing to plan.
        </div>
      ) : (
        <fieldset
          className="group flush"
          style={{ border: "1px solid var(--hairline)", margin: 0 }}
        >
          <legend className="small mute" style={{ padding: "0 var(--s2)" }}>
            Files
          </legend>
          {r.candidates.map((c: any) => (
            <label
              key={c.path}
              className="row"
              style={{
                padding: "var(--s3) var(--s4)",
                borderTop: "1px solid var(--hairline)",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={picked.includes(c.path)}
                onChange={() => toggle(c.path)}
                disabled={!canPlan}
              />
              <span className="mono">{c.path}</span>
            </label>
          ))}
        </fieldset>
      )}
      <div className="row">
        <label className="small mute" htmlFor="prof">
          Standards profile
        </label>
        <select id="prof" value={profile} onChange={(e) => setProfile(e.target.value)}>
          {profiles?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} {p.version}
            </option>
          ))}
        </select>
      </div>
      {profiles && (
        <p className="small mute">{profiles.find((p) => p.id === profile)?.description}</p>
      )}
      {err && <Failed message={err} />}
      <div className="row">
        <button
          className="pri"
          disabled={!canPlan || !picked.length}
          aria-busy={busy}
          onClick={async () => {
            setErr("");
            setBusy(true);
            try {
              const j = await post("/transformation-plans", {
                snapshotId: id,
                files: picked,
                profileId: profile,
              });
              location.hash = `job/${j.id}`;
            } catch (e) {
              setErr(`${(e as Error).message}. Pick different files or another profile.`);
              setBusy(false);
            }
          }}
        >
          Plan the change
        </button>
        {!canPlan && (
          <span className="small mute">Engineers plan changes. Your role can review them.</span>
        )}
        {canPlan && picked.length > 0 && (
          <span className="small mute">{picked.length} selected</span>
        )}
      </div>
    </section>
  );
}
