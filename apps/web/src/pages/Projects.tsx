import { useState } from "react";
import { api, post } from "../api";
import { useApi, when } from "../hooks";
import type { User } from "../main";
import { Chevron, Failed, Head, Loading, Tag } from "../ui";

const canEngineer = (u: User) => u.roles.some((r) => r === "engineer" || r === "admin");

export function Projects({ user }: { user: User }) {
  const { data, error, reload } = useApi<any[]>("/projects");
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Head title="Projects" />
      {canEngineer(user) && (
        <form
          className="group"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setErr("");
            try {
              const r = await post("/projects", { name });
              location.hash = `project/${r.id}`;
            } catch (x) {
              setErr((x as Error).message);
              setBusy(false);
            }
          }}
        >
          <label htmlFor="pname">
            <h2>New project</h2>
          </label>
          <div className="row">
            <input
              id="pname"
              placeholder="Payments web estate"
              value={name}
              onChange={(e) => setName(e.target.value)}
              style={{ flex: 1 }}
              aria-invalid={!!err}
            />
            <button className="pri" disabled={name.trim().length < 2} aria-busy={busy}>
              Create project
            </button>
          </div>
          {err && <Failed message={err} />}
        </form>
      )}
      {error ? (
        <Failed message={`Projects didn't load: ${error}`} retry={reload} />
      ) : !data ? (
        <Loading label="Loading projects" />
      ) : !data.length ? (
        <div className="group">
          <h2>No projects yet</h2>
          <p className="mute">
            {canEngineer(user)
              ? "Create one above, then upload a repository to analyse."
              : "An engineer creates projects. They will show up here."}
          </p>
        </div>
      ) : (
        <nav className="group flush" aria-label="Projects">
          {data.map((p) => (
            <a key={p.id} href={`#project/${p.id}`} className="rowlink">
              <span style={{ flex: 1 }}>
                <b>{p.name}</b>
                <span className="meta">
                  <span>{p.snapshots} snapshots</span>
                  <span>{p.jobs} jobs</span>
                  <span>Created {when(p.created_at)}</span>
                </span>
              </span>
              <Chevron />
            </a>
          ))}
        </nav>
      )}
    </>
  );
}

export function ProjectPage({ id, user }: { id: string; user: User }) {
  const {
    data: p,
    error,
    reload,
  } = useApi<any>(`/projects/${id}`, (d) =>
    d.snapshots.some(
      (s: any) => s.discovery_status === "QUEUED" || s.discovery_status === "RUNNING",
    ),
  );
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const upload = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    setErr("");
    try {
      const fd = new FormData();
      fd.append("file", f);
      await api(`/projects/${id}/repository-snapshots`, { method: "POST", body: fd });
      await reload();
    } catch (e) {
      setErr(`${(e as Error).message}. Upload a .zip of the repository and try again.`);
    } finally {
      setBusy(false);
    }
  };
  if (error) return <Failed message={`This project didn't load: ${error}`} retry={reload} />;
  if (!p) return <Loading label="Loading project" />;
  return (
    <>
      <Head crumb={<a href="#projects">Projects</a>} title={p.name} />
      {canEngineer(user) && (
        <div
          className={`drop ${over ? "over" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            void upload(e.dataTransfer.files[0]);
          }}
        >
          {busy ? (
            <span role="status">Taking a snapshot…</span>
          ) : (
            <>
              Drop a repository .zip here, or{" "}
              <label>
                choose a file
                <input
                  type="file"
                  accept=".zip"
                  hidden
                  onChange={(e) => void upload(e.target.files?.[0])}
                />
              </label>
              <p className="small" style={{ marginTop: "var(--s2)" }}>
                Generated, vendored and binary files are left out. Everything else becomes a
                snapshot that can&rsquo;t be changed.
              </p>
            </>
          )}
        </div>
      )}
      {err && <Failed message={err} />}
      <section className="group flush" aria-labelledby="snaps">
        <div className="group-title" style={{ padding: "var(--s4) var(--s5) var(--s2)" }}>
          <h2 id="snaps">Snapshots</h2>
        </div>
        {p.snapshots.length === 0 && (
          <p className="mute" style={{ padding: "0 var(--s5) var(--s4)" }}>
            No snapshots yet. Upload a repository to start.
          </p>
        )}
        {p.snapshots.map((s: any) => (
          <a key={s.id} href={`#snapshot/${s.id}`} className="rowlink">
            <span style={{ flex: 1 }}>
              <b>{s.source_name}</b>
              <span className="meta">
                <span className="mono">{s.content_id}</span>
                <span>{s.file_count} files</span>
                <span>{s.excluded_count} left out</span>
                <span>
                  {s.created_by_name}, {when(s.created_at)}
                </span>
              </span>
            </span>
            <Tag s={s.discovery_status}>
              {s.discovery_status === "SUCCEEDED" ? "Analysed" : undefined}
            </Tag>
            <Chevron />
          </a>
        ))}
      </section>
      <section className="group flush" aria-labelledby="jobs">
        <div className="group-title" style={{ padding: "var(--s4) var(--s5) var(--s2)" }}>
          <h2 id="jobs">Transformations</h2>
        </div>
        {p.jobs.length === 0 && (
          <p className="mute" style={{ padding: "0 var(--s5) var(--s4)" }}>
            None yet. Open a snapshot and pick files to plan one.
          </p>
        )}
        {p.jobs.map((j: any) => (
          <a key={j.id} href={`#job/${j.id}`} className="rowlink">
            <span style={{ flex: 1 }}>
              <b>{j.files} files to TypeScript</b>
              <span className="meta">
                <span>Profile {j.profile_id}</span>
                <span>
                  Planned by {j.created_by_name}, {when(j.created_at)}
                </span>
              </span>
            </span>
            <Tag s={j.status} />
            <Chevron />
          </a>
        ))}
      </section>
    </>
  );
}
