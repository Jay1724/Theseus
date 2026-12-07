import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useApi, when } from "../hooks";
import { Failed, Loading, Tag, words } from "../ui";

interface Comp {
  id: string;
  lane: string;
  system: string;
  name: string;
  dir: string;
  kind: string;
  files: string[];
  languages: Record<string, number>;
  types: number;
  functions: number;
  external: string[];
  legacy?: string;
  details?: string[];
}
interface Edge {
  from: string;
  to: string;
  weight: number;
  status: "OBSERVED" | "NAME_MATCHED";
  kind: string;
}
interface Activity {
  commits: number;
  last_at: string;
  last_author: string;
  last_message: string;
}

const LANG: Record<string, string> = {
  swift: "Swift",
  "objective-c": "Objective-C",
  kotlin: "Kotlin",
  java: "Java",
  csharp: "C#",
  python: "Python",
  javascript: "JavaScript",
  typescript: "TypeScript",
  cobol: "COBOL",
  sql: "SQL",
  vbnet: "VB.NET",
};
const RELATION: Record<string, [string, string]> = {
  depends: ["Depends on", "Used by"],
  calls: ["Calls", "Called by"],
  implements: ["Serves", "Served by"],
  reads: ["Reads", "Read by"],
  deploys: ["Deploys", "Deployed by"],
};
const short = (iso: string) =>
  new Date(iso).toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric" });
const langs = (c: Comp) =>
  Object.entries(c.languages)
    .sort((a, b) => b[1] - a[1])
    .map(([l]) => LANG[l] ?? l)
    .join(", ");

export function useArchitecture(id: string) {
  return useApi<any>(`/repository-snapshots/${id}/architecture`);
}

/** The layered map: platforms as lanes, systems inside, components as cards, lines for dependencies. */
export function ArchitectureView({
  id,
  data,
  selected,
  onSelect,
  onHistory,
}: {
  id: string;
  data: any;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onHistory: (componentId: string) => void;
}) {
  const arch = data.architecture as {
    lanes: { id: string; name: string; components: string[] }[];
    components: Comp[];
    edges: Edge[];
    unmapped: number;
  };
  const activity = data.activity as Record<string, Activity>;
  const commits = data.commits as {
    sha: string;
    seq: number;
    authored_at: string;
    message: string;
  }[];
  const [since, setSince] = useState("");
  const [hover, setHover] = useState<string | null>(null);
  const byId = useMemo(() => new Map(arch.components.map((c) => [c.id, c])), [arch]);
  const { data: changed } = useApi<any[]>(
    since ? `/repository-snapshots/${id}/history?since=${since}` : null,
  );
  const changedSet = useMemo(
    () => new Set((since && changed ? changed : []).flatMap((c: any) => c.components as string[])),
    [since, changed],
  );

  const mapRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef(new Map<string, HTMLElement>());
  const [lines, setLines] = useState<{ d: string; e: Edge }[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });

  const measure = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const box = map.getBoundingClientRect();
    setSize({ w: box.width, h: box.height });
    const out: { d: string; e: Edge }[] = [];
    for (const e of arch.edges) {
      const a = cardRefs.current.get(e.from)?.getBoundingClientRect();
      const b = cardRefs.current.get(e.to)?.getBoundingClientRect();
      if (!a || !b) continue;
      const ax = a.left + a.width / 2 - box.left;
      const bx = b.left + b.width / 2 - box.left;
      const down = b.top > a.bottom;
      const up = b.bottom < a.top;
      const ay = (down ? a.bottom : up ? a.top : a.top + a.height / 2) - box.top;
      const by = (down ? b.top : up ? b.bottom : b.top + b.height / 2) - box.top;
      const bend = Math.max(24, Math.abs(by - ay) / 2);
      const d =
        down || up
          ? `M${ax},${ay} C${ax},${ay + (down ? bend : -bend)} ${bx},${by - (down ? bend : -bend)} ${bx},${by}`
          : `M${ax},${ay} C${ax},${ay - 40} ${bx},${by - 40} ${bx},${by}`;
      out.push({ d, e });
    }
    setLines(out);
  }, [arch]);

  useLayoutEffect(() => {
    measure();
    const ro = new ResizeObserver(measure);
    if (mapRef.current) ro.observe(mapRef.current);
    return () => ro.disconnect();
  }, [measure]);

  const focus = hover ?? selected;
  const sel = selected ? byId.get(selected) : undefined;

  return (
    <div className="archwrap">
      <div className="row spread">
        <div className="row">
          <label className="small mute" htmlFor="since">
            Highlight changes after
          </label>
          <select
            id="since"
            value={since}
            onChange={(e) => setSince(e.target.value)}
            disabled={!commits.length}
          >
            <option value="">{commits.length ? "Nothing selected" : "No Git history"}</option>
            {commits.slice(1).map((c) => (
              <option key={c.sha} value={c.sha}>
                {short(c.authored_at)}: {c.message.slice(0, 60)}
              </option>
            ))}
          </select>
          {since && changed && (
            <span className="small">
              {changedSet.size} {changedSet.size === 1 ? "component" : "components"} changed in{" "}
              {changed.length} {changed.length === 1 ? "commit" : "commits"}
            </span>
          )}
        </div>
        <div className="legend small mute" aria-label="Legend">
          <span>
            <svg width="28" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="28" y2="4" className="lg-solid" />
            </svg>
            Read from code
          </span>
          <span>
            <svg width="28" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="28" y2="4" className="lg-dash" />
            </svg>
            Matched by name
          </span>
        </div>
      </div>

      <div className="archgrid">
        <div className="map" ref={mapRef} onMouseLeave={() => setHover(null)}>
          <svg className="wires" width={size.w} height={size.h} aria-hidden="true">
            {lines.map(({ d, e }, i) => {
              const on = focus && (e.from === focus || e.to === focus);
              return (
                <path
                  key={i}
                  d={d}
                  className={`wire ${e.status === "NAME_MATCHED" ? "matched" : ""} ${on ? "on" : focus ? "dim" : ""}`}
                />
              );
            })}
          </svg>
          {arch.lanes.map((lane) => {
            const comps = lane.components.map((id) => byId.get(id)!).filter(Boolean);
            const systems = [...new Set(comps.map((c) => c.system))];
            return (
              <section className="lane" key={lane.id} aria-label={lane.name}>
                <h3 className="lane-name">{lane.name}</h3>
                <div className="lane-body">
                  {systems.map((sys) => (
                    <div className="system" key={sys}>
                      {(systems.length > 1 || comps.length > 1) && (
                        <div className="system-name">{sys}</div>
                      )}
                      <div className="cards">
                        {comps
                          .filter((c) => c.system === sys)
                          .map((c) => {
                            const act = activity[c.id];
                            const isChanged = changedSet.has(c.id);
                            return (
                              <button
                                key={c.id}
                                ref={(el) => {
                                  if (el) cardRefs.current.set(c.id, el);
                                  else cardRefs.current.delete(c.id);
                                }}
                                className={`card ${selected === c.id ? "sel" : ""} ${isChanged ? "changed" : ""} ${hover && hover !== c.id && !arch.edges.some((e) => (e.from === hover && e.to === c.id) || (e.to === hover && e.from === c.id)) ? "faded" : ""}`}
                                aria-pressed={selected === c.id}
                                onClick={() => onSelect(selected === c.id ? null : c.id)}
                                onMouseEnter={() => setHover(c.id)}
                                onFocus={() => setHover(c.id)}
                                onBlur={() => setHover(null)}
                              >
                                <span className="card-name">{c.name}</span>
                                <span className="card-meta">
                                  {c.files.length} {c.files.length === 1 ? "file" : "files"}
                                  {langs(c) ? `, ${langs(c)}` : ""}
                                </span>
                                {(c.legacy || isChanged || act) && (
                                  <span className="card-tags">
                                    {c.legacy && <Tag s="legacy">Legacy</Tag>}
                                    {isChanged && <Tag s="new">Changed</Tag>}
                                    {act && !isChanged && (
                                      <span className="card-meta">
                                        Changed {short(act.last_at)}
                                      </span>
                                    )}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>

        <aside className="group detail" aria-live="polite">
          {sel ? (
            <Detail
              c={sel}
              arch={arch}
              byId={byId}
              act={activity[sel.id]}
              onSelect={onSelect}
              onHistory={onHistory}
            />
          ) : (
            <>
              <h2>What&rsquo;s where</h2>
              <p className="small mute">
                Select a component to see what it holds, what it depends on and when it last
                changed. Hover to trace its lines.
              </p>
              <div className="figures">
                <div className="figure bare">
                  <b>{arch.components.length}</b>
                  <span>Components</span>
                </div>
                <div className="figure bare">
                  <b>{arch.edges.length}</b>
                  <span>Dependencies</span>
                </div>
              </div>
              {arch.unmapped > 0 && (
                <p className="small mute">
                  {arch.unmapped} build, config and documentation files sit outside the map.
                </p>
              )}
            </>
          )}
        </aside>
      </div>
    </div>
  );
}

function Detail({
  c,
  arch,
  byId,
  act,
  onSelect,
  onHistory,
}: {
  c: Comp;
  arch: { edges: Edge[] };
  byId: Map<string, Comp>;
  act?: Activity;
  onSelect: (id: string) => void;
  onHistory: (id: string) => void;
}) {
  const out = arch.edges.filter((e) => e.from === c.id);
  const inc = arch.edges.filter((e) => e.to === c.id);
  const groups: [string, Edge[], "to" | "from"][] = [];
  for (const [kind, [outLabel, inLabel]] of Object.entries(RELATION)) {
    const o = out.filter((e) => e.kind === kind);
    const i = inc.filter((e) => e.kind === kind);
    if (o.length) groups.push([outLabel, o, "to"]);
    if (i.length) groups.push([inLabel, i, "from"]);
  }
  return (
    <>
      <div className="head">
        <span className="small mute">
          {words(c.lane === "ios" ? "iOS" : c.lane)} lane, {c.system}
        </span>
        <h2>{c.name}</h2>
        <span className="mono small mute">{c.dir}</span>
      </div>
      {c.legacy && <div className="notice">{c.legacy}</div>}
      <p className="small">
        {c.files.length} {c.files.length === 1 ? "file" : "files"}
        {langs(c) ? ` in ${langs(c)}` : ""}
        {c.types ? `, ${c.types} types` : ""}
        {c.functions ? `, ${c.functions} functions` : ""}.
      </p>
      {c.details && c.details.length > 0 && (
        <div>
          <h3>{c.kind === "contract" ? "Endpoints" : "Tables"}</h3>
          <ul className="small mono">
            {c.details.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        </div>
      )}
      {groups.map(([label, edges, side]) => (
        <div key={label}>
          <h3>{label}</h3>
          <ul className="links">
            {edges.map((e) => {
              const other = byId.get(side === "to" ? e.to : e.from);
              return other ? (
                <li key={other.id + e.kind}>
                  <button className="quiet" onClick={() => onSelect(other.id)}>
                    {other.name}
                  </button>
                  <span className="small mute">
                    {other.system}
                    {e.status === "NAME_MATCHED" ? ", matched by name" : ""}
                  </span>
                </li>
              ) : null;
            })}
          </ul>
        </div>
      ))}
      {!groups.length && (
        <p className="small mute">No dependencies to or from other components were found.</p>
      )}
      {c.external.length > 0 && (
        <div>
          <h3>Outside packages</h3>
          <p className="small mono">{c.external.join(", ")}</p>
        </div>
      )}
      <div>
        <h3>Last change</h3>
        {act ? (
          <p className="small">
            {act.last_message.split("\n")[0]}
            <span className="mute">
              {" "}
              by {act.last_author}, {short(act.last_at)}. Changed in {act.commits}{" "}
              {act.commits === 1 ? "commit" : "commits"}.
            </span>
          </p>
        ) : (
          <p className="small mute">No Git history for this component.</p>
        )}
        {act && (
          <button className="quiet" onClick={() => onHistory(c.id)}>
            Show its history
          </button>
        )}
      </div>
      <details>
        <summary className="small">Files</summary>
        <ul className="small mono">
          {c.files.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      </details>
    </>
  );
}

/** What changed when: commits newest first, filtered by system or component. */
export function HistoryView({
  id,
  data,
  component,
  setComponent,
}: {
  id: string;
  data: any;
  component: string;
  setComponent: (c: string) => void;
}) {
  const arch = data.architecture as { components: Comp[] };
  const [system, setSystem] = useState("");
  const q = new URLSearchParams();
  if (component) q.set("component", component);
  if (system) q.set("system", system);
  const {
    data: commits,
    error,
    reload,
  } = useApi<any[]>(
    data.history.status === "READ" ? `/repository-snapshots/${id}/history?${q}` : null,
  );
  const byId = useMemo(() => new Map(arch.components.map((c) => [c.id, c])), [arch]);
  const systems = useMemo(() => [...new Set(arch.components.map((c) => c.system))].sort(), [arch]);
  const activity = data.activity as Record<string, Activity>;
  const top = Object.entries(activity)
    .sort((a, b) => b[1].commits - a[1].commits)
    .slice(0, 6);
  const max = top[0]?.[1].commits ?? 1;

  if (data.history.status !== "READ")
    return (
      <div className="group">
        <h2>No Git history in this snapshot</h2>
        <p className="mute">
          {data.history.status === "FAILED"
            ? `The .git folder couldn't be read: ${data.history.error}. Upload a fresh copy of the repository.`
            : "Theseus reads history from the repository's .git folder. Zip the whole folder, including the hidden .git, and upload it again. For example: zip -r repo.zip . from inside the repository."}
        </p>
      </div>
    );

  const months = new Map<string, any[]>();
  for (const c of commits ?? []) {
    const key = new Date(c.authored_at).toLocaleDateString("en-ZA", {
      month: "long",
      year: "numeric",
    });
    months.set(key, [...(months.get(key) ?? []), c]);
  }

  return (
    <>
      <div className="meta">
        <span>
          {data.history.commit_count} commits on {data.history.branch ?? "HEAD"}
          {data.history.truncated ? ", newest only" : ""}
        </span>
        <span className="mono">{String(data.history.head).slice(0, 12)}</span>
        <span>Author email addresses are not stored.</span>
      </div>
      <div className="cols">
        <section className="group" aria-labelledby="most">
          <h2 id="most">Most changed</h2>
          <ul className="bars">
            {top.map(([cid, a]) => (
              <li key={cid}>
                <button className="quiet" onClick={() => setComponent(cid)}>
                  {byId.get(cid)?.name ?? cid}
                </button>
                <span className="bar" aria-hidden="true">
                  <i style={{ width: `${(a.commits / max) * 100}%` }} />
                </span>
                <span className="small nums">{a.commits}</span>
              </li>
            ))}
          </ul>
        </section>
        <section className="group" aria-labelledby="filter">
          <h2 id="filter">Filter</h2>
          <div className="row">
            <label className="small mute" htmlFor="hsys">
              System
            </label>
            <select id="hsys" value={system} onChange={(e) => setSystem(e.target.value)}>
              <option value="">All systems</option>
              {systems.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </div>
          <div className="row">
            <label className="small mute" htmlFor="hcomp">
              Component
            </label>
            <select id="hcomp" value={component} onChange={(e) => setComponent(e.target.value)}>
              <option value="">All components</option>
              {arch.components.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.system}: {c.name}
                </option>
              ))}
            </select>
          </div>
          {(system || component) && (
            <button
              className="quiet"
              onClick={() => {
                setSystem("");
                setComponent("");
              }}
            >
              Clear filters
            </button>
          )}
        </section>
      </div>
      {error ? (
        <Failed message={`History didn't load: ${error}`} retry={reload} />
      ) : !commits ? (
        <Loading label="Loading history" />
      ) : commits.length === 0 ? (
        <div className="group mute">No commits touch this selection.</div>
      ) : (
        [...months.entries()].map(([month, list]) => (
          <section className="group flush" key={month} aria-label={month}>
            <div className="group-title" style={{ padding: "var(--s4) var(--s5) var(--s2)" }}>
              <h2>{month}</h2>
            </div>
            <ul className="list">
              {list.map((c) => (
                <li key={c.sha} className="commit">
                  <div className="commit-main">
                    <b>{c.message.split("\n")[0]}</b>
                    <span className="meta">
                      <span>{c.author}</span>
                      <span>{when(c.authored_at)}</span>
                      <span className="mono">{c.sha.slice(0, 8)}</span>
                    </span>
                    <span className="card-tags">
                      {(c.components as string[]).map((cid) => (
                        <button key={cid} className="chipbtn" onClick={() => setComponent(cid)}>
                          {byId.get(cid)?.name ?? cid}
                        </button>
                      ))}
                    </span>
                    <details>
                      <summary className="small">
                        {c.files.length} {c.files.length === 1 ? "file" : "files"}
                        {c.files_truncated ? " (first 500)" : ""}
                      </summary>
                      <ul className="small">
                        {c.files.map((f: any) => (
                          <li key={f.path}>
                            <Tag
                              s={
                                f.change === "added"
                                  ? "new"
                                  : f.change === "deleted"
                                    ? "high"
                                    : "skip"
                              }
                            >
                              {words(f.change)}
                            </Tag>{" "}
                            <span className="mono">{f.path}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </>
  );
}
