import { useApi } from "../hooks";

export function Dashboard() {
  const { data: d, error } = useApi<any>("/dashboard");
  if (error) return <div className="banner err">{error}</div>;
  if (!d) return null;
  const rate =
    d.verifiedModernisationRate === null
      ? "—"
      : `${Math.round(d.verifiedModernisationRate * 100)}%`;
  const stats: [string, string | number, string][] = [
    ["Projects", d.projects, "modernisation projects"],
    ["Snapshots analysed", d.snapshots, "immutable source snapshots"],
    ["Technologies", d.technologies, "distinct technologies detected"],
    ["Candidates", d.candidates, "files a pack can take on"],
    ["Transformations", d.transformationsCompleted, "jobs that produced changes"],
    ["Security findings", d.securityFindings, "across all snapshots"],
    ["Pending approvals", d.pendingApprovals, "plans and changes waiting"],
  ];
  return (
    <>
      <div>
        <h1>Dashboard</h1>
        <p className="mute">
          Every number comes from records in this installation. Nothing here is illustrative.
        </p>
      </div>
      <div
        className="panel on-blue"
        style={{ background: "var(--sb)", color: "#fff", borderColor: "var(--sb)" }}
      >
        <div className="row between">
          <div className="stat">
            <b>{rate}</b>
            <span style={{ color: "#c9d7ff" }}>
              Verified modernisation rate: delivered jobs that passed every required gate, out of{" "}
              {d.verifiedJobs} verified
            </span>
          </div>
          <div className="row">
            <span className="chip PASSED">{d.verification.passed} passed</span>
            <span className="chip PARTIAL">{d.verification.partial} partial</span>
            <span className="chip FAILED">{d.verification.failed} failed</span>
          </div>
        </div>
      </div>
      <div className="grid">
        {stats.map(([label, v, sub]) => (
          <div className="panel stat" key={label}>
            <span>{label}</span>
            <b>{v}</b>
            <span>{sub}</span>
          </div>
        ))}
      </div>
    </>
  );
}
