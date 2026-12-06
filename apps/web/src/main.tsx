import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { api, post, setToken, token } from "./api";
import { Dashboard } from "./pages/Dashboard";
import { Projects, ProjectPage } from "./pages/Projects";
import { SnapshotPage } from "./pages/Snapshot";
import { JobPage } from "./pages/Job";
import { AuditPage } from "./pages/Audit";

export interface User {
  id: string;
  name: string;
  roles: string[];
}

function useHash() {
  const [hash, setHash] = useState(location.hash.slice(1) || "dashboard");
  useEffect(() => {
    const on = () => setHash(location.hash.slice(1) || "dashboard");
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return hash;
}

function Login({ onIn }: { onIn: (u: User) => void }) {
  const [users, setUsers] = useState<(User & { email: string })[]>([]);
  const [err, setErr] = useState("");
  useEffect(() => {
    api("/auth/config").then(
      (c) => setUsers(c.users),
      (e) => setErr(String(e.message)),
    );
  }, []);
  return (
    <div className="login">
      <div className="card">
        <h1>Theseus</h1>
        <p className="mute" style={{ margin: 0 }}>
          Development sign-in. Production uses the bank's identity provider (OIDC). Users below are
          fictional.
        </p>
        {err && <div className="banner err">{err}</div>}
        {users.map((u) => (
          <button
            key={u.id}
            onClick={async () => {
              const r = await post("/auth/dev-login", { userId: u.id });
              setToken(r.token);
              onIn(r.user);
            }}
          >
            <span>{u.name}</span>
            <span className="chip">{u.roles.join(", ")}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checked, setChecked] = useState(false);
  const [system, setSystem] = useState<any>(null);
  const hash = useHash();
  useEffect(() => {
    if (!token()) return setChecked(true);
    api("/me")
      .then(setUser, () => setToken(null))
      .finally(() => setChecked(true));
  }, []);
  useEffect(() => {
    if (user) api("/system").then(setSystem, () => undefined);
  }, [user]);
  if (!checked) return null;
  if (!user) return <Login onIn={setUser} />;

  const [route, id] = hash.split("/");
  const nav = (r: string, label: string) => (
    <a
      href={`#${r}`}
      className={
        route === r || (r === "projects" && ["project", "snapshot", "job"].includes(route ?? ""))
          ? "on"
          : ""
      }
    >
      {label}
    </a>
  );
  let page = <Dashboard />;
  if (route === "projects") page = <Projects user={user} />;
  if (route === "project" && id) page = <ProjectPage id={id} user={user} />;
  if (route === "snapshot" && id) page = <SnapshotPage id={id} user={user} />;
  if (route === "job" && id) page = <JobPage id={id} user={user} />;
  if (route === "audit") page = <AuditPage />;

  return (
    <div className="shell">
      <nav className="side">
        <div className="brand">Theseus</div>
        <div className="tag">Understand. Modernise. Transform. Verify.</div>
        {nav("dashboard", "Dashboard")}
        {nav("projects", "Projects")}
        {nav("audit", "Audit")}
        <div className="who">
          <span>Signed in as</span>
          <b>{user.name}</b>
          <span>{user.roles.join(", ")}</span>
          <br />
          <button
            onClick={() => {
              setToken(null);
              setUser(null);
            }}
          >
            Sign out
          </button>
        </div>
      </nav>
      <main>
        {system && !system.runner.isolated && (
          <div className="banner">
            Runner <b>{system.runner.id}</b> is not isolated.{" "}
            {system.unisolatedExecutionAllowed
              ? "Repository tests are being executed without isolation (development fixtures only)."
              : "Repository tests will be BLOCKED until an isolated runner is configured."}{" "}
            Model provider: <b>{system.model}</b>.
          </div>
        )}
        {page}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
