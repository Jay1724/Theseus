import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { api, DEMO, post, setToken, token } from "./api";
import { Dashboard } from "./pages/Dashboard";
import { Projects, ProjectPage } from "./pages/Projects";
import { SnapshotPage } from "./pages/Snapshot";
import { JobPage } from "./pages/Job";
import { AuditPage } from "./pages/Audit";
import { Failed, words } from "./ui";

export interface User {
  id: string;
  name: string;
  roles: string[];
}

function useHash() {
  const [hash, setHash] = useState(location.hash.slice(1) || "overview");
  useEffect(() => {
    const on = () => {
      setHash(location.hash.slice(1) || "overview");
      window.scrollTo(0, 0);
    };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return hash;
}

function SignIn({ onIn }: { onIn: (u: User) => void }) {
  const [users, setUsers] = useState<(User & { email: string })[]>([]);
  const [err, setErr] = useState("");
  useEffect(() => {
    api("/auth/config").then(
      (c) => setUsers(c.users),
      (e) =>
        setErr(
          `Can't reach the Theseus server: ${e.message}. Check that it is running, then reload.`,
        ),
    );
  }, []);
  return (
    <div className="signin">
      <div className="signin-in">
        <div className="head">
          <h1>Theseus</h1>
          <p className="mute">Rebuild legacy code plank by plank, while the app keeps sailing.</p>
          {DEMO && (
            <p className="small mute">
              This is a read-only demo with fictional data. Choose anyone to look around.
            </p>
          )}
        </div>
        {err && <Failed message={err} />}
        <div className="group flush" aria-label="Choose who to sign in as">
          {users.map((u) => (
            <button
              key={u.id}
              className="person"
              onClick={async () => {
                try {
                  const r = await post("/auth/dev-login", { userId: u.id });
                  setToken(r.token);
                  onIn(r.user);
                } catch (e) {
                  setErr((e as Error).message);
                }
              }}
            >
              <span>{u.name}</span>
              <span className="mute small">{u.roles.map(words).join(", ")}</span>
            </button>
          ))}
        </div>
        <p className="small mute">
          Development sign-in with fictional people. In production you sign in with the bank&rsquo;s
          identity provider.
        </p>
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
  if (!user) return <SignIn onIn={setUser} />;

  const [route, id] = hash.split("/");
  const section =
    route === "audit"
      ? "audit"
      : route === "overview" || route === "dashboard"
        ? "overview"
        : "projects";
  const link = (r: string, label: string) => (
    <a href={`#${r}`} aria-current={section === r ? "page" : undefined}>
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
    <>
      <header className="bar">
        <div className="bar-in">
          <a href="#overview" className="wordmark">
            Theseus
          </a>
          <nav className="nav" aria-label="Main">
            {link("overview", "Overview")}
            {link("projects", "Projects")}
            {link("audit", "Audit")}
          </nav>
          <div className="who">
            <span>
              {user.name} <span className="mute role">{user.roles.map(words).join(", ")}</span>
            </span>
            <button
              className="quiet"
              onClick={() => {
                setToken(null);
                setUser(null);
              }}
            >
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="page">
        {system?.demo && (
          <div className="notice">
            Read-only demo. Everything here was recorded from a real Theseus run on a fictional
            sample bank. Buttons that would change data are switched off; run Theseus locally to
            upload your own code.
          </div>
        )}
        {system && !system.demo && (!system.runner.isolated || !system.requireApprovals) && (
          <div className="notice">
            Development mode.{" "}
            {!system.runner.isolated &&
              (system.unisolatedExecutionAllowed
                ? "Tests run outside a sandbox, so use the sample bank, not real code. "
                : "Repository tests stay blocked until an isolated runner is set up. ")}
            {!system.requireApprovals &&
              "Approvals are off: a change can be delivered once every required check passes. "}
            {system.model === "none" ? "No AI model is connected." : `AI model: ${system.model}.`}
          </div>
        )}
        {page}
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
