import { useState } from "react";
import { api, post } from "../api";
import { useApi, when } from "../hooks";
import type { User } from "../main";

export function Projects({ user }: { user: User }) {
  const { data, error, reload } = useApi<any[]>("/projects");
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const canCreate = user.roles.some((r) => r === "engineer" || r === "admin");
  return (
    <>
      <h1>Projects</h1>
      {canCreate && (
        <form
          className="panel"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const r = await post("/projects", { name });
              location.hash = `project/${r.id}`;
            } catch (x) {
              setErr((x as Error).message);
            }
            setName("");
            void reload();
          }}
        >
          <h2>New project</h2>
          <div className="row">
            <input
              aria-label="Project name"
              placeholder="e.g. Payments web estate"
              value={name}
              onChange={(e) => setName(e.target.value)}
              style={{ flex: 1 }}
            />
            <button className="pri" disabled={name.trim().length < 2}>
              Create
            </button>
          </div>
          {err && <div className="banner err">{err}</div>}
        </form>
      )}
      {error && <div className="banner err">{error}</div>}
      <div className="panel scroll">
        <table>
          <thead>
            <tr>
              <th>Project</th>
              <th className="n">Snapshots</th>
              <th className="n">Jobs</th>
              <th>Created</th>
            </tr>
          </thead>
          <tbody>
            {data?.map((p) => (
              <tr key={p.id}>
                <td>
                  <a href={`#project/${p.id}`}>{p.name}</a>
                </td>
                <td className="n">{p.snapshots}</td>
                <td className="n">{p.jobs}</td>
                <td>{when(p.created_at)}</td>
              </tr>
            ))}
            {data && !data.length && (
              <tr>
                <td colSpan={4} className="mute">
                  No projects yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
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
  const canUpload = user.roles.some((r) => r === "engineer" || r === "admin");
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
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (error) return <div className="banner err">{error}</div>;
  if (!p) return null;
  return (
    <>
      <div>
        <a href="#projects" className="small mute">
          Projects
        </a>
        <h1>{p.name}</h1>
      </div>
      {canUpload && (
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
            "Creating snapshot…"
          ) : (
            <>
              Drop a repository <b>.zip</b> here, or{" "}
              <label style={{ textDecoration: "underline", cursor: "pointer" }}>
                choose a file
                <input
                  type="file"
                  accept=".zip"
                  hidden
                  onChange={(e) => void upload(e.target.files?.[0])}
                />
              </label>
              . Generated, vendored and binary files are excluded; the rest becomes an immutable
              snapshot.
            </>
          )}
        </div>
      )}
      {err && <div className="banner err">{err}</div>}
      <div className="panel scroll">
        <h2>Snapshots</h2>
        <table>
          <thead>
            <tr>
              <th>Snapshot</th>
              <th>Source</th>
              <th className="n">Files</th>
              <th className="n">Excluded</th>
              <th>Analysis</th>
              <th>Uploaded</th>
            </tr>
          </thead>
          <tbody>
            {p.snapshots.map((s: any) => (
              <tr key={s.id}>
                <td>
                  <a href={`#snapshot/${s.id}`} className="mono">
                    {s.content_id}
                  </a>
                </td>
                <td>{s.source_name}</td>
                <td className="n">{s.file_count}</td>
                <td className="n">{s.excluded_count}</td>
                <td>
                  <span className={`chip ${s.discovery_status}`}>{s.discovery_status}</span>
                </td>
                <td>
                  {when(s.created_at)} · {s.created_by_name}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="panel scroll">
        <h2>Transformation jobs</h2>
        <table>
          <thead>
            <tr>
              <th>Job</th>
              <th>Status</th>
              <th>Pack</th>
              <th>Profile</th>
              <th className="n">Files</th>
              <th>Planned by</th>
            </tr>
          </thead>
          <tbody>
            {p.jobs.map((j: any) => (
              <tr key={j.id}>
                <td>
                  <a href={`#job/${j.id}`} className="mono">
                    {j.id}
                  </a>
                </td>
                <td>
                  <span className={`chip ${j.status}`}>{j.status}</span>
                </td>
                <td>{j.pack_id}</td>
                <td>{j.profile_id}</td>
                <td className="n">{j.files}</td>
                <td>{j.created_by_name}</td>
              </tr>
            ))}
            {!p.jobs.length && (
              <tr>
                <td colSpan={6} className="mute">
                  Open a snapshot and choose files to plan a transformation.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
