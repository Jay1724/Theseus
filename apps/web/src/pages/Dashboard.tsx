import { useApi, when } from "../hooks";
import { Chevron, Failed, Head, Loading, Tag, words } from "../ui";

const STEPS = ["Upload", "Analyse", "Plan", "Transform", "Verify", "Deliver"];
const ACTIVE = ["PLAN_APPROVED", "TRANSFORMING", "VERIFYING"];

type State = "active" | "waiting" | "todo" | "done" | "stopped";
interface Now {
  step: number; // 1-based
  state: State;
  title: string;
  detail: string;
  href: string;
  action: string;
  context?: string;
  checks?: { dimension: string; status: string }[];
}

/** Where the most recent piece of work stands, as one of six steps. */
function jobStep(j: any, approvalsOn: boolean): Omit<Now, "href" | "action" | "context"> {
  const n = `${j.files} ${j.files === 1 ? "file" : "files"}`;
  switch (j.status) {
    case "PLANNED":
      return {
        step: 3,
        state: "waiting",
        title: "Waiting for plan approval",
        detail: `A second person approves the plan for ${n} before anything changes.`,
      };
    case "PLAN_APPROVED":
      return {
        step: 4,
        state: "waiting",
        title: `Queued to transform ${n}`,
        detail: "The worker picks it up in a moment.",
      };
    case "TRANSFORMING":
      return {
        step: 4,
        state: "active",
        title: `Transforming ${n}`,
        detail: "Applying the pack's recipes to each file.",
      };
    case "VERIFYING":
      return {
        step: 5,
        state: "active",
        title: "Verifying",
        detail: "Compiling, running the tests before and after, comparing every result.",
      };
    case "AWAITING_REVIEW":
      return {
        step: 5,
        state: "waiting",
        title: "Waiting for review",
        detail: "Checks are done. A second person reviews the diff and the evidence.",
      };
    case "CHANGES_APPROVED":
      return {
        step: 6,
        state: "todo",
        title: "Ready to deliver",
        detail: approvalsOn
          ? "Approved. Deliver to create a branch, a patch and a provenance record."
          : "Every required check passed. Deliver to create a branch, a patch and a provenance record.",
      };
    case "DELIVERED":
      return {
        step: 6,
        state: "done",
        title: `Delivered ${n}`,
        detail: "Branch, patch and provenance are ready. Nothing was merged.",
      };
    case "CHANGES_REJECTED":
      return {
        step: 5,
        state: "stopped",
        title: "Stopped at verification",
        detail: approvalsOn
          ? "The changes were rejected in review."
          : "A required check failed, so the changes were rejected.",
      };
    case "CANCELLED":
      return {
        step: 4,
        state: "stopped",
        title: "Cancelled",
        detail: "Someone cancelled this transformation.",
      };
    default:
      return {
        step: 4,
        state: "stopped",
        title: "Transformation failed",
        detail: "Open it to see the error.",
      };
  }
}

function whereNow(d: any): Now {
  const job = d.recentJobs[0];
  const snap = d.latestSnapshot;
  const jobIsCurrent =
    job &&
    (ACTIVE.includes(job.status) || !snap || new Date(job.created_at) >= new Date(snap.created_at));
  if (jobIsCurrent) {
    return {
      ...jobStep(job, d.requireApprovals),
      href: `#job/${job.id}`,
      action: job.status === "CHANGES_APPROVED" ? "Open and deliver" : "Open transformation",
      context: job.project_name,
      checks: job.checks ?? undefined,
    };
  }
  if (snap) {
    if (snap.discovery_status === "QUEUED" || snap.discovery_status === "RUNNING")
      return {
        step: 2,
        state: "active",
        title: `Analysing ${snap.source_name}`,
        detail: "Detecting technologies, parsing code and scanning for findings.",
        href: `#snapshot/${snap.id}`,
        action: "Open snapshot",
      };
    if (snap.discovery_status === "FAILED")
      return {
        step: 2,
        state: "stopped",
        title: "Analysis failed",
        detail: `${snap.source_name} couldn't be analysed. Open it to see why.`,
        href: `#snapshot/${snap.id}`,
        action: "Open snapshot",
      };
    return {
      step: 3,
      state: "todo",
      title: "Plan a change",
      detail: `${snap.source_name} is analysed. Pick the files to modernise first.`,
      href: `#snapshot/${snap.id}`,
      action: "Choose files",
    };
  }
  if (d.latestProject)
    return {
      step: 1,
      state: "todo",
      title: "Upload a repository",
      detail: `Drop a .zip of the code into ${d.latestProject.name} to start.`,
      href: `#project/${d.latestProject.id}`,
      action: "Open project",
    };
  return {
    step: 1,
    state: "todo",
    title: "Create a project",
    detail: "A project holds the repositories you want to modernise.",
    href: "#projects",
    action: "Go to projects",
  };
}

function Track({ now }: { now: Now }) {
  return (
    <ol className="steps" aria-label={`Step ${now.step} of ${STEPS.length}: ${now.title}`}>
      {STEPS.map((label, i) => {
        const n = i + 1;
        const cls =
          n < now.step || (n === now.step && now.state === "done")
            ? "done"
            : n === now.step
              ? now.state
              : "";
        return (
          <li key={label} className={cls} aria-current={n === now.step ? "step" : undefined}>
            <span className="node" aria-hidden="true">
              {cls === "done" ? (
                <svg width="12" height="12" viewBox="0 0 12 12">
                  <path
                    d="M2.5 6.2 5 8.6 9.6 3.6"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              ) : cls === "stopped" ? (
                "!"
              ) : (
                n
              )}
            </span>
            <span className="step-label">{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function Dashboard() {
  const {
    data: d,
    error,
    reload,
  } = useApi<any>("/dashboard", (x) => {
    const j = x.recentJobs[0];
    const s = x.latestSnapshot;
    return (
      (j && ACTIVE.includes(j.status)) ||
      (s && (s.discovery_status === "QUEUED" || s.discovery_status === "RUNNING"))
    );
  });
  if (error) return <Failed message={`The overview didn't load: ${error}`} retry={reload} />;
  if (!d) return <Loading label="Loading overview" />;
  const now = whereNow(d);
  const rate =
    d.verifiedModernisationRate === null
      ? "None yet"
      : `${Math.round(d.verifiedModernisationRate * 100)}%`;
  const figures: [string, number | string][] = [
    ["Projects", d.projects],
    ["Snapshots", d.snapshots],
    ["Technologies found", d.technologies],
    ["Security findings", d.securityFindings],
    ["Files delivered", d.filesDelivered],
  ];
  return (
    <>
      <Head title="Overview" meta={["Every figure comes from this installation's records."]} />
      <section className={`now ${now.state}`} aria-labelledby="now-title" aria-live="polite">
        <div className="now-text">
          {now.context && <p className="now-context">{now.context}</p>}
          <p className="now-step">
            Step {now.step} <span>of {STEPS.length}</span>
          </p>
          <h2 id="now-title">{now.title}</h2>
          <p>{now.detail}</p>
          <a className="now-action" href={now.href}>
            {now.action}
          </a>
        </div>
        <div className="now-visual">
          <Track now={now} />
          {now.checks && now.checks.length > 0 && (
            <ul className="now-checks" aria-label="Verification results">
              {now.checks.map((c) => (
                <li key={c.dimension}>
                  <Tag s={c.status}>{`${words(c.dimension)} ${words(c.status).toLowerCase()}`}</Tag>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {d.recentJobs.length > 1 && (
        <section className="group flush" aria-labelledby="recent">
          <div className="group-title" style={{ padding: "var(--s4) var(--s5) var(--s2)" }}>
            <h2 id="recent">Recent transformations</h2>
          </div>
          {d.recentJobs.map((j: any) => {
            const s = jobStep(j, d.requireApprovals);
            return (
              <a key={j.id} href={`#job/${j.id}`} className="rowlink">
                <span style={{ flex: 1 }}>
                  <b>{s.title}</b>
                  <span className="meta">
                    <span>{j.project_name}</span>
                    <span>
                      Step {s.step} of {STEPS.length}
                    </span>
                    <span>Updated {when(j.updated_at)}</span>
                  </span>
                </span>
                <Tag s={j.status}>
                  {!d.requireApprovals && j.status === "CHANGES_APPROVED"
                    ? "Checks passed"
                    : undefined}
                </Tag>
                <Chevron />
              </a>
            );
          })}
        </section>
      )}

      <div className="cols">
        <section className="group" aria-labelledby="ver">
          <div className="group-title">
            <h2 id="ver">Verified modernisation rate</h2>
            <span className="mute small">{d.verifiedJobs} verified jobs</span>
          </div>
          <div className="figure bare">
            <b>{rate}</b>
            <span>Delivered jobs out of jobs that reached verification</span>
          </div>
          <div className="row">
            <span className="tag ok">{d.verification.passed} passed</span>
            <span className="tag warn">{d.verification.partial} partial</span>
            <span className="tag bad">{d.verification.failed} failed</span>
          </div>
        </section>
        <section className="group flush" aria-label="Counts">
          <div className="figures">
            {figures.map(([label, v]) => (
              <div className="figure" key={label}>
                <b>{v}</b>
                <span>{label}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}
