import { useApi } from "../hooks";
import { Failed, Head, Loading } from "../ui";

/** The estate as a hull: one plank per candidate file (up to 36), blue once rebuilt and delivered. */
function Hull({ total, done }: { total: number; done: number }) {
  const n = total > 0 ? Math.min(total, 36) : 24;
  const filled = total > 0 ? Math.round((n * done) / total) : 0;
  const x0 = 20;
  const w = (580 - x0) / n;
  return (
    <div className="hull">
      <svg
        viewBox="0 0 600 220"
        role="img"
        aria-label={`${done} of ${total} candidate files rebuilt and delivered`}
      >
        <defs>
          <clipPath id="hull-shape">
            <path d="M20 78 H580 L528 190 Q300 206 72 190 Z" />
          </clipPath>
        </defs>
        <path className="hull-line" d="M300 78 V12 M304 18 L388 70 H304 Z M296 26 L232 70 H296 Z" />
        <g clipPath="url(#hull-shape)">
          {Array.from({ length: n }, (_, i) => (
            <rect
              key={i}
              className={`plank ${i < filled ? "new" : ""}`}
              x={x0 + i * w}
              y={70}
              width={w}
              height={140}
            />
          ))}
        </g>
        <path className="hull-line" d="M20 78 H580 L528 190 Q300 206 72 190 Z" />
        <path className="hull-line" d="M0 212 Q75 204 150 212 T300 212 T450 212 T600 212" />
      </svg>
      <div className="hull-key">
        <span>
          <i style={{ background: "var(--plank-new)" }} />
          Rebuilt and delivered
        </span>
        <span>
          <i style={{ background: "var(--plank-old)" }} />
          Still legacy
        </span>
      </div>
    </div>
  );
}

export function Dashboard() {
  const { data: d, error, reload } = useApi<any>("/dashboard");
  if (error) return <Failed message={`The overview didn't load: ${error}`} retry={reload} />;
  if (!d) return <Loading label="Loading overview" />;
  const rate =
    d.verifiedModernisationRate === null
      ? "None yet"
      : `${Math.round(d.verifiedModernisationRate * 100)}%`;
  const figures: [string, number | string][] = [
    ["Projects", d.projects],
    ["Snapshots", d.snapshots],
    ["Technologies found", d.technologies],
    ["Security findings", d.securityFindings],
    ["Waiting for approval", d.pendingApprovals],
  ];
  return (
    <>
      <Head title="Overview" meta={["Every figure comes from this installation's records."]} />
      <section className="tile" aria-labelledby="estate">
        <div className="head">
          <h2 id="estate">The estate, plank by plank</h2>
          <div className="big">
            {d.filesDelivered}
            <span className="mute" style={{ fontSize: "var(--t-xl)" }}>
              {" "}
              / {d.candidates}
            </span>
          </div>
          <p>Candidate files rebuilt, verified, approved by a second person and delivered.</p>
          {d.candidates === 0 && <p>Upload a snapshot in Projects to see the hull fill in.</p>}
        </div>
        <Hull total={d.candidates} done={d.filesDelivered} />
      </section>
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
