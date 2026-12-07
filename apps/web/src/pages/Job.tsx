import { useMemo, useState } from "react";
import { diffLines } from "diff";
import { download, post } from "../api";
import { useApi, when } from "../hooks";
import type { User } from "../main";
import { Failed, Head, Loading, Segmented, Tag, words } from "../ui";

const ACTIVE = ["PLAN_APPROVED", "TRANSFORMING", "VERIFYING"];
const STEPS: [string, string][] = [
  ["Planned", "PLANNED"],
  ["Plan approved", "PLAN_APPROVED"],
  ["Transformed", "TRANSFORMING"],
  ["Verified", "VERIFYING"],
  ["In review", "AWAITING_REVIEW"],
  ["Approved", "CHANGES_APPROVED"],
  ["Delivered", "DELIVERED"],
];
type Tab = "plan" | "changes" | "verification" | "history";

export function JobPage({ id, user }: { id: string; user: User }) {
  const {
    data: j,
    error,
    reload,
  } = useApi<any>(`/transformation-jobs/${id}`, (d) => ACTIVE.includes(d.status));
  const { data: system } = useApi<any>("/system");
  const [tab, setTab] = useState<Tab>("plan");
  const [comment, setComment] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  if (error) return <Failed message={`This transformation didn't load: ${error}`} retry={reload} />;
  if (!j) return <Loading label="Loading transformation" />;

  const isApprover = user.roles.some((r) => r === "approver" || r === "admin");
  const approvalsOn = system?.requireApprovals !== false;
  const canDeliver = isApprover || (!approvalsOn && user.roles.includes("engineer"));
  const isCreator = user.id === j.created_by;
  const act = async (path: string, body?: unknown) => {
    setErr("");
    setBusy(true);
    try {
      await post(`/transformation-jobs/${id}/${path}`, body);
      setComment("");
      await reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const idx = STEPS.findIndex(([, s]) => s === j.status);
  const closed = ["FAILED", "CANCELLED", "CHANGES_REJECTED"].includes(j.status);
  const reached = closed
    ? Math.max(0, ...j.history.map((h: any) => STEPS.findIndex(([, s]) => s === h.data?.from)))
    : idx;
  const gates = j.verification?.gates_passed;
  const files = j.plan.files.filter((f: any) => f.status === "transformed").length;

  return (
    <>
      <Head
        crumb={<a href={`#project/${j.project_id}`}>Project</a>}
        title={`${files} ${files === 1 ? "file" : "files"} to TypeScript`}
        aside={
          <Tag s={j.status}>
            {system?.requireApprovals === false && j.status === "CHANGES_APPROVED"
              ? "Checks passed"
              : undefined}
          </Tag>
        }
        meta={[
          `Pack ${j.pack_id} ${j.pack_version}`,
          `Profile ${j.profile_id} ${j.profile_version}`,
          `Planned by ${j.created_by_name}, ${when(j.created_at)}`,
          <span className="mono" key="id">
            {j.id}
          </span>,
        ]}
      />
      <div className="track" aria-label="Progress">
        {STEPS.map(([label], i) => {
          const stop = closed && i === reached + 1;
          const cls = stop
            ? "stop"
            : j.status === "DELIVERED" || i < (closed ? reached + 1 : idx)
              ? "done"
              : i === idx
                ? "current"
                : "";
          return (
            <div key={label} className={cls} aria-current={i === idx ? "step" : undefined}>
              {stop ? words(j.status) : label}
            </div>
          );
        })}
      </div>
      {j.error && <Failed message={j.error} />}

      <section className="group" aria-label="Next step">
        {j.status === "PLANNED" &&
          (isApprover && !isCreator ? (
            <>
              <h2>Approve this plan?</h2>
              <p className="mute small">
                Approving starts the transformation and verification. Read the files, risks and
                checks in Plan first.
              </p>
              <textarea
                aria-label="Comment"
                placeholder="Comment, required if you reject"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
              <div className="row">
                <button
                  className="pri"
                  disabled={busy}
                  aria-busy={busy}
                  onClick={() => act("plan-approval", { decision: "approved", comment })}
                >
                  Approve plan
                </button>
                <button
                  className="danger"
                  disabled={busy || !comment.trim()}
                  onClick={() => act("plan-approval", { decision: "rejected", comment })}
                >
                  Reject plan
                </button>
              </div>
            </>
          ) : (
            <p>
              {isCreator
                ? "Waiting for someone else with the approver role. You planned this, so you can't approve it."
                : "Waiting for an approver."}
            </p>
          ))}
        {ACTIVE.includes(j.status) && (
          <div className="row spread" role="status">
            <span>
              {j.status === "PLAN_APPROVED"
                ? "Queued. The transformation starts in a moment."
                : j.status === "TRANSFORMING"
                  ? "Applying recipes to each file."
                  : "Compiling, running tests before and after, comparing results."}
            </span>
            <button className="danger" disabled={busy} onClick={() => act("cancel")}>
              Cancel
            </button>
          </div>
        )}
        {j.status === "AWAITING_REVIEW" &&
          (isApprover && !isCreator ? (
            <>
              <h2>Review the changes</h2>
              {gates ? (
                <div className="notice ok">
                  Every required check passed. Read the diff and the evidence before you approve.
                </div>
              ) : (
                <div className="notice bad">
                  A required check failed, so these changes can only be rejected. Verification says
                  which.
                </div>
              )}
              <textarea
                aria-label="Review comment"
                placeholder="Review comment, required if you reject"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
              <div className="row">
                <button
                  className="pri"
                  disabled={busy || !gates}
                  aria-busy={busy}
                  onClick={() => act("change-approval", { decision: "approved", comment })}
                >
                  Approve changes
                </button>
                <button
                  className="danger"
                  disabled={busy || !comment.trim()}
                  onClick={() => act("change-approval", { decision: "rejected", comment })}
                >
                  Reject changes
                </button>
              </div>
            </>
          ) : (
            <p>The changes are ready. Someone else with the approver role reviews them.</p>
          ))}
        {j.status === "CHANGES_APPROVED" &&
          (canDeliver ? (
            <div className="row spread">
              <span>
                {approvalsOn ? "Approved." : "Every required check passed."} Delivering creates a
                branch, a patch and a provenance record. Nothing is merged.
              </span>
              <button
                className="pri"
                disabled={busy}
                aria-busy={busy}
                onClick={() => act("delivery")}
              >
                Deliver
              </button>
            </div>
          ) : (
            <p>Ready to deliver. An approver delivers it next.</p>
          ))}
        {j.status === "DELIVERED" && j.delivery && (
          <>
            <h2>Delivered</h2>
            <p>
              Branch <span className="mono">{j.delivery.branch}</span>, commit{" "}
              <span className="mono">{j.delivery.commit_sha.slice(0, 12)}</span>. Nothing was
              merged: open a pull request from the bundle, or apply the patch.
            </p>
            <div className="row">
              <button
                onClick={() =>
                  download(`/deliveries/${j.delivery.id}/patch`, `${j.id}.patch`).catch((e) =>
                    setErr((e as Error).message),
                  )
                }
              >
                Download patch
              </button>
              <button
                onClick={() =>
                  download(`/deliveries/${j.delivery.id}/bundle`, `${j.id}.bundle`).catch((e) =>
                    setErr((e as Error).message),
                  )
                }
              >
                Download git bundle
              </button>
              <button
                onClick={() =>
                  download(
                    `/deliveries/${j.delivery.id}/provenance`,
                    `${j.id}-provenance.json`,
                  ).catch((e) => setErr((e as Error).message))
                }
              >
                Download provenance
              </button>
            </div>
            <code className="small mute">
              git fetch {j.id}.bundle {j.delivery.branch}:{j.delivery.branch}
            </code>
          </>
        )}
        {closed && (
          <p>
            This transformation is closed: {words(j.status).toLowerCase()}. History shows who
            decided and why.
          </p>
        )}
        {err && <Failed message={err} />}
      </section>

      <Segmented<Tab>
        label="Transformation views"
        value={tab}
        onChange={setTab}
        options={[
          ["plan", "Plan"],
          ["changes", `Changes ${j.changes.length}`],
          ["verification", "Verification"],
          ["history", "History"],
        ]}
      />
      {tab === "plan" && <PlanView plan={j.plan} />}
      {tab === "changes" && <Changes changes={j.changes} status={j.status} />}
      {tab === "verification" && <Verification v={j.verification} status={j.status} />}
      {tab === "history" && <History h={j.history} approvals={j.approvals} />}
    </>
  );
}

function PlanView({ plan }: { plan: any }) {
  return (
    <>
      <section className="group flush">
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>File</th>
                <th>Outcome</th>
                <th>Recipes</th>
                <th>Protected behaviour</th>
                <th>Covered by tests</th>
              </tr>
            </thead>
            <tbody>
              {plan.files.map((f: any) => (
                <tr key={f.path}>
                  <td className="mono small">
                    {f.path}
                    {f.status === "transformed" && (
                      <div className="mute">becomes {f.newPath.split("/").pop()}</div>
                    )}
                  </td>
                  <td>
                    <Tag s={f.status}>{f.status === "transformed" ? "Will change" : undefined}</Tag>
                    {f.reason && <div className="small mute">{f.reason}</div>}
                  </td>
                  <td className="small">
                    {f.recipes.map((r: any) => `${r.id} ×${r.count}`).join(", ") || "None"}
                    {f.manual.length > 0 && (
                      <div className="mute">{f.manual.length} left for a person</div>
                    )}
                  </td>
                  <td className="small">{f.bankingBehaviours.join(", ") || "None found"}</td>
                  <td className="small mono">
                    {f.coveredBy.join(", ") || <Tag s="PARTIAL">No tests</Tag>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <div className="cols">
        <section className="group flush">
          <div className="group-title" style={{ padding: "var(--s4) var(--s5) var(--s2)" }}>
            <h2>Risks</h2>
          </div>
          {plan.risks.length === 0 && (
            <p className="mute" style={{ padding: "0 var(--s5) var(--s4)" }}>
              No risks identified.
            </p>
          )}
          <ul className="list">
            {plan.risks.map((r: any, i: number) => (
              <li key={i}>
                <Tag s={r.level} />
                <span className="small grow">{r.text}</span>
              </li>
            ))}
          </ul>
        </section>
        <section className="group">
          <h2>Checks before approval</h2>
          <ol className="small">
            {plan.validationSteps.map((v: string) => (
              <li key={v}>{v}</li>
            ))}
          </ol>
          <h3>AI</h3>
          <p className="small">{plan.aiStep}</p>
        </section>
      </div>
      <section className="group">
        <h2>What this pack won&rsquo;t do</h2>
        <ul className="small mute">
          {plan.pack.limitations.map((l: string) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </section>
    </>
  );
}

interface Row {
  l?: string;
  r?: string;
  ln?: number;
  rn?: number;
  lc: string;
  rc: string;
}
function sideBySide(before: string, after: string): Row[] {
  const rows: Row[] = [];
  let a = 1;
  let b = 1;
  const parts = diffLines(before, after);
  const lines = (v: string) => v.replace(/\n$/, "").split("\n");
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (!p.added && !p.removed)
      for (const l of lines(p.value)) rows.push({ l, r: l, ln: a++, rn: b++, lc: "", rc: "" });
    else if (p.removed) {
      const next = parts[i + 1];
      const del = lines(p.value);
      const add = next?.added ? lines(next.value) : [];
      if (next?.added) i++;
      for (let k = 0; k < Math.max(del.length, add.length); k++)
        rows.push({
          l: del[k],
          r: add[k],
          ln: del[k] !== undefined ? a++ : undefined,
          rn: add[k] !== undefined ? b++ : undefined,
          lc: del[k] !== undefined ? "del" : "",
          rc: add[k] !== undefined ? "add" : "",
        });
    } else for (const r of lines(p.value)) rows.push({ r, rn: b++, lc: "", rc: "add" });
  }
  return rows;
}

function Changes({ changes, status }: { changes: any[]; status: string }) {
  const [i, setI] = useState(0);
  const c = changes[i];
  const rows = useMemo(() => (c ? sideBySide(c.before, c.after) : []), [c]);
  if (!c)
    return (
      <div className="group mute">
        {ACTIVE.includes(status) || status === "PLANNED"
          ? "Changes appear here once the plan is approved and the files are transformed."
          : "This transformation produced no changes."}
      </div>
    );
  return (
    <>
      {changes.length > 1 && (
        <Segmented<string>
          label="Changed files"
          value={String(i)}
          onChange={(v) => setI(Number(v))}
          options={changes.map((x, k) => [String(k), x.new_path.split("/").pop()])}
        />
      )}
      <div className="code">
        <div className="code-head">
          <div className="side-l">{c.path}</div>
          <div>{c.new_path}</div>
        </div>
        <div className="diff" role="table" aria-label={`Side-by-side diff of ${c.path}`}>
          {rows.map((r, k) => [
            <div key={`a${k}`} className={`ln side-l ${r.lc}`}>
              {r.ln ?? ""}
            </div>,
            <div key={`l${k}`} className={`side-l ${r.lc}`}>
              {r.l ?? ""}
            </div>,
            <div key={`b${k}`} className={`ln ${r.rc}`}>
              {r.rn ?? ""}
            </div>,
            <div key={`r${k}`} className={r.rc}>
              {r.r ?? ""}
            </div>,
          ])}
        </div>
      </div>
      <p className="small mute">
        Secrets are redacted in this view. Content hashes: before {c.before_hash.slice(0, 12)},
        after {c.after_hash.slice(0, 12)}.
      </p>
      <div className="cols">
        <section className="group">
          <h2>Recipes applied</h2>
          <ul className="small">
            {c.recipes.map((r: any) => (
              <li key={r.id}>
                <span className="mono">{r.id}</span> {r.version}, {r.count}×
                {r.lines.length ? `, lines ${r.lines.slice(0, 8).join(", ")}` : ""}
              </li>
            ))}
          </ul>
        </section>
        <section className="group">
          <h2>Left for a person</h2>
          <ul className="small">
            {c.manual.map((m: any, k: number) => (
              <li key={k}>
                Line {m.line}: {m.reason}
              </li>
            ))}
            {c.untyped_parameters > 0 && (
              <li>{c.untyped_parameters} parameters still have no type</li>
            )}
            {!c.manual.length && !c.untyped_parameters && <li className="mute">Nothing</li>}
          </ul>
        </section>
        <section className="group">
          <h2>AI assistance</h2>
          <p className="small">
            <Tag s={c.ai.status} /> {c.ai.reason}
          </p>
          {c.ai.suggestions.map((s: any, k: number) => (
            <p key={k} className="small">
              <span className="mono">
                {s.function}({s.parameter}: {s.type})
              </span>{" "}
              {s.applied ? (
                <Tag s="new">Applied, AI-inferred</Tag>
              ) : (
                <Tag s="skip">Not applied</Tag>
              )}{" "}
              <span className="mute">{s.rationale}</span>
            </p>
          ))}
        </section>
      </div>
    </>
  );
}

function Verification({ v, status }: { v: any; status: string }) {
  if (!v)
    return (
      <div className="group mute">
        {ACTIVE.includes(status)
          ? "Verification is running. Results appear here when it finishes."
          : "Verification runs after the plan is approved and the files are transformed."}
      </div>
    );
  const r = v.report;
  return (
    <>
      <div className="meta">
        <span>
          Runner {r.runner.id}, {r.runner.isolated ? "isolated container" : "not isolated"}
        </span>
        <span>TypeScript {r.typescriptVersion}</span>
        <span>{when(v.created_at)}</span>
      </div>
      <section className="group flush" aria-label="Checks">
        {r.checks.map((c: any) => (
          <div className="check" key={c.dimension}>
            <span>
              <b>{words(c.dimension)}</b>
              {r.requiredGates.includes(c.dimension) && (
                <span className="small mute"> required</span>
              )}
            </span>
            <span>
              <Tag s={c.status} />
            </span>
            <span>
              {c.summary}
              {c.durationMs ? (
                <span className="small mute"> in {(c.durationMs / 1000).toFixed(1)}s</span>
              ) : null}
            </span>
            {c.details?.length > 0 && (
              <ul>
                {c.details.map((d: string, i: number) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </section>
      <section className="group">
        <h2>Which tests load which changed files</h2>
        <ul className="small">
          {r.testCoverage.map((t: any) => (
            <li key={t.test}>
              <span className="mono">{t.test}</span>:{" "}
              {t.covers.length ? (
                t.covers.join(", ")
              ) : (
                <span className="mute">none of the changed files</span>
              )}
            </li>
          ))}
          {!r.testCoverage.length && <li className="mute">No test files in this snapshot.</li>}
        </ul>
      </section>
    </>
  );
}

function History({ h, approvals }: { h: any[]; approvals: any[] }) {
  return (
    <>
      <section className="group flush">
        <div className="group-title" style={{ padding: "var(--s4) var(--s5) var(--s2)" }}>
          <h2>Decisions</h2>
        </div>
        {approvals.length === 0 && (
          <p className="mute" style={{ padding: "0 var(--s5) var(--s4)" }}>
            No one has approved or rejected anything yet.
          </p>
        )}
        <ul className="list">
          {approvals.map((a, i) => (
            <li key={i}>
              <Tag s={a.decision}>{`${words(a.kind)} ${a.decision}`}</Tag>
              <span className="grow small">
                <b>{a.user_name}</b>, {when(a.created_at)}
                {a.comment && <span className="mute">: &ldquo;{a.comment}&rdquo;</span>}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className="group flush scroll">
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Event</th>
              <th>By</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody>
            {h.map((e, i) => (
              <tr key={i}>
                <td className="small nums">{when(e.created_at)}</td>
                <td className="mono small">{e.action}</td>
                <td className="small">{e.actor_id}</td>
                <td className="mono small mute">{JSON.stringify(e.data).slice(0, 140)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
