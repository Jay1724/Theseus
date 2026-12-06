import { useMemo, useState } from "react";
import { diffLines } from "diff";
import { download, post } from "../api";
import { useApi, when } from "../hooks";
import type { User } from "../main";

const ACTIVE = ["PLAN_APPROVED", "TRANSFORMING", "VERIFYING"];
const STEPS: [string, string[]][] = [
  ["Planned", ["PLANNED"]],
  ["Plan approved", ["PLAN_APPROVED"]],
  ["Transformed", ["TRANSFORMING"]],
  ["Verified", ["VERIFYING"]],
  ["Review", ["AWAITING_REVIEW"]],
  ["Approved", ["CHANGES_APPROVED"]],
  ["Delivered", ["DELIVERED"]],
];

export function JobPage({ id, user }: { id: string; user: User }) {
  const {
    data: j,
    error,
    reload,
  } = useApi<any>(`/transformation-jobs/${id}`, (d) => ACTIVE.includes(d.status));
  const [tab, setTab] = useState("plan");
  const [comment, setComment] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  if (error) return <div className="banner err">{error}</div>;
  if (!j) return null;

  const isApprover = user.roles.some((r) => r === "approver" || r === "admin");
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
  const idx = STEPS.findIndex(([, s]) => s.includes(j.status));
  const terminalBad = ["FAILED", "CANCELLED", "CHANGES_REJECTED"].includes(j.status);
  const lastGood = terminalBad
    ? Math.max(
        0,
        ...j.history.map((h: any) => STEPS.findIndex(([, s]) => s.includes(h.data?.from))),
      )
    : idx;
  const gates = j.verification?.gates_passed;

  return (
    <>
      <div>
        <a href={`#project/${j.project_id}`} className="small mute">
          Project
        </a>
        <div className="row between">
          <h1>Transformation {j.id}</h1>
          <span className={`chip ${j.status}`}>{j.status.replace(/_/g, " ")}</span>
        </div>
        <p className="mute small" style={{ margin: "6px 0 0" }}>
          {j.pack_id}@{j.pack_version} · profile {j.profile_id}@{j.profile_version} · planned by{" "}
          {j.created_by_name} {when(j.created_at)}
        </p>
      </div>
      <div className="steps">
        {STEPS.map(([label], i) => (
          <div
            key={label}
            className={
              terminalBad && i === lastGood + 1
                ? "bad"
                : i < (terminalBad ? lastGood + 1 : idx) || j.status === "DELIVERED"
                  ? "done"
                  : i === idx
                    ? "now"
                    : ""
            }
          >
            {terminalBad && i === lastGood + 1 ? j.status.replace(/_/g, " ").toLowerCase() : label}
          </div>
        ))}
      </div>
      {j.error && <div className="banner err">{j.error}</div>}

      <div className="panel">
        {j.status === "PLANNED" &&
          (isApprover && !isCreator ? (
            <>
              <h2>Approve this plan?</h2>
              <p className="small mute" style={{ margin: 0 }}>
                Approval starts the transformation and verification. Review the files, risks and
                validation steps in the Plan tab first.
              </p>
              <textarea
                placeholder="Comment (optional for approval, required for rejection)"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
              <div className="row">
                <button
                  className="pri"
                  disabled={busy}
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
            <p style={{ margin: 0 }}>
              {isCreator
                ? "Waiting for a second person with the approver role to approve your plan (separation of duties)."
                : "Waiting for an approver."}
            </p>
          ))}
        {ACTIVE.includes(j.status) && (
          <div className="row between">
            <span>
              {j.status === "PLAN_APPROVED"
                ? "Queued for transformation…"
                : j.status === "TRANSFORMING"
                  ? "Applying recipes…"
                  : "Compiling, testing and comparing behaviour…"}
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
                <div className="banner ok">
                  All required verification gates passed. Read the diff and the verification
                  evidence before approving.
                </div>
              ) : (
                <div className="banner err">
                  Required gates did not all pass. These changes can only be rejected.
                </div>
              )}
              <textarea
                placeholder="Review comment (required to reject)"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
              <div className="row">
                <button
                  className="pri"
                  disabled={busy || !gates}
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
            <p style={{ margin: 0 }}>
              Changes are ready. A second person with the approver role must review them.
            </p>
          ))}
        {j.status === "CHANGES_APPROVED" &&
          (isApprover ? (
            <div className="row between">
              <span>
                Approved. Create the delivery: a branch with a provenance-stamped commit, a patch
                and a provenance record.
              </span>
              <button className="pri" disabled={busy} onClick={() => act("delivery")}>
                Create delivery
              </button>
            </div>
          ) : (
            <p style={{ margin: 0 }}>Approved; waiting for an approver to create the delivery.</p>
          ))}
        {j.status === "DELIVERED" && j.delivery && (
          <>
            <div>
              Delivered on branch <b className="mono">{j.delivery.branch}</b> at commit{" "}
              <span className="mono">{j.delivery.commit_sha.slice(0, 12)}</span>. Nothing was
              merged: open a pull request from the bundle or apply the patch.
            </div>
            <div className="row">
              <button
                onClick={() => download(`/deliveries/${j.delivery.id}/patch`, `${j.id}.patch`)}
              >
                Patch
              </button>
              <button
                onClick={() => download(`/deliveries/${j.delivery.id}/bundle`, `${j.id}.bundle`)}
              >
                Git bundle
              </button>
              <button
                onClick={() =>
                  download(`/deliveries/${j.delivery.id}/provenance`, `${j.id}-provenance.json`)
                }
              >
                Provenance
              </button>
            </div>
            <code className="small mute">
              git fetch {j.id}.bundle {j.delivery.branch}:{j.delivery.branch}
            </code>
          </>
        )}
        {["CANCELLED", "CHANGES_REJECTED", "FAILED"].includes(j.status) && (
          <p style={{ margin: 0 }}>
            This job is closed ({j.status.replace(/_/g, " ").toLowerCase()}). See History for who
            decided and why.
          </p>
        )}
        {err && <div className="banner err">{err}</div>}
      </div>

      <div className="tabs" role="tablist">
        {[
          ["plan", "Plan"],
          ["changes", `Changes (${j.changes.length})`],
          ["verification", "Verification"],
          ["history", "History"],
        ].map(([k, label]) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            className={tab === k ? "on" : ""}
            onClick={() => setTab(k!)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "plan" && <PlanView plan={j.plan} />}
      {tab === "changes" && <Changes changes={j.changes} />}
      {tab === "verification" && <Verification v={j.verification} />}
      {tab === "history" && <History h={j.history} approvals={j.approvals} />}
    </>
  );
}

function PlanView({ plan }: { plan: any }) {
  return (
    <>
      <div className="panel scroll">
        <h2>Files</h2>
        <table>
          <thead>
            <tr>
              <th>File</th>
              <th>Outcome</th>
              <th>Recipes</th>
              <th>Protected behaviour</th>
              <th>Tests</th>
            </tr>
          </thead>
          <tbody>
            {plan.files.map((f: any) => (
              <tr key={f.path}>
                <td className="mono small">
                  {f.path}
                  {f.status === "transformed" && (
                    <>
                      {" "}
                      → <span className="chip new">{f.newPath.split("/").pop()}</span>
                    </>
                  )}
                </td>
                <td>
                  <span className={`chip ${f.status}`}>{f.status}</span>
                  {f.reason && <div className="small mute">{f.reason}</div>}
                </td>
                <td className="small">
                  {f.recipes.map((r: any) => `${r.id} ×${r.count}`).join(", ") || "—"}
                  {f.manual.length > 0 && (
                    <div className="mute">{f.manual.length} manual items</div>
                  )}
                </td>
                <td className="small">{f.bankingBehaviours.join(", ") || "—"}</td>
                <td className="small mono">
                  {f.coveredBy.join(", ") || <span className="chip PARTIAL">none</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid">
        <div className="panel">
          <h2>Risks</h2>
          {plan.risks.map((r: any, i: number) => (
            <div key={i} className="row" style={{ alignItems: "flex-start", flexWrap: "nowrap" }}>
              <span className={`chip ${r.level}`}>{r.level}</span>
              <span className="small">{r.text}</span>
            </div>
          ))}
          {!plan.risks.length && <span className="mute">No risks identified.</span>}
        </div>
        <div className="panel">
          <h2>Validation steps</h2>
          <ol className="small" style={{ margin: 0, paddingLeft: 18 }}>
            {plan.validationSteps.map((v: string) => (
              <li key={v}>{v}</li>
            ))}
          </ol>
          <h3>AI step</h3>
          <span className="small">{plan.aiStep}</span>
        </div>
        <div className="panel">
          <h2>Pack limitations</h2>
          <ul className="small mute" style={{ margin: 0, paddingLeft: 18 }}>
            {plan.pack.limitations.map((l: string) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          <span className="small mute">Engine {plan.engineVersion}</span>
        </div>
      </div>
    </>
  );
}

function sideBySide(before: string, after: string) {
  const rows: { l?: string; r?: string; lc: string; rc: string }[] = [];
  const parts = diffLines(before, after);
  const lines = (v: string) => v.replace(/\n$/, "").split("\n");
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (!p.added && !p.removed)
      for (const l of lines(p.value)) rows.push({ l, r: l, lc: "", rc: "" });
    else if (p.removed) {
      const next = parts[i + 1];
      const del = lines(p.value);
      const add = next?.added ? lines(next.value) : [];
      if (next?.added) i++;
      for (let k = 0; k < Math.max(del.length, add.length); k++)
        rows.push({
          l: del[k],
          r: add[k],
          lc: del[k] !== undefined ? "del" : "gap",
          rc: add[k] !== undefined ? "add" : "gap",
        });
    } else for (const r of lines(p.value)) rows.push({ l: undefined, r, lc: "gap", rc: "add" });
  }
  return rows;
}

function Changes({ changes }: { changes: any[] }) {
  const [i, setI] = useState(0);
  const c = changes[i];
  const rows = useMemo(() => (c ? sideBySide(c.before, c.after) : []), [c]);
  if (!c) return <div className="panel mute">No changes yet.</div>;
  return (
    <div className="panel">
      <div className="row">
        {changes.map((x, k) => (
          <button key={x.id} className={k === i ? "pri" : ""} onClick={() => setI(k)}>
            {x.new_path.split("/").pop()}
          </button>
        ))}
      </div>
      <div className="small mute">
        Secrets are redacted in this view. Before hash{" "}
        <span className="mono">{c.before_hash.slice(0, 12)}</span> · after hash{" "}
        <span className="mono">{c.after_hash.slice(0, 12)}</span>
      </div>
      <div className="diff" role="table" aria-label="Side-by-side diff">
        <div className="h">{c.path} (legacy)</div>
        <div className="h">{c.new_path} (transformed)</div>
        {rows.map((r, k) => [
          <div key={`l${k}`} className={r.lc}>
            {r.l ?? ""}
          </div>,
          <div key={`r${k}`} className={r.rc}>
            {r.r ?? ""}
          </div>,
        ])}
      </div>
      <div className="grid">
        <div>
          <h3>Recipes applied</h3>
          <ul className="small" style={{ paddingLeft: 18 }}>
            {c.recipes.map((r: any) => (
              <li key={r.id}>
                <span className="mono">
                  {r.id}@{r.version}
                </span>{" "}
                ×{r.count}
                {r.lines.length ? ` (lines ${r.lines.slice(0, 8).join(", ")})` : ""}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3>Left for a human</h3>
          <ul className="small" style={{ paddingLeft: 18 }}>
            {c.manual.map((m: any, k: number) => (
              <li key={k}>
                Line {m.line}: {m.reason}
              </li>
            ))}
            {c.untyped_parameters > 0 && <li>{c.untyped_parameters} parameters still untyped</li>}
            {!c.manual.length && !c.untyped_parameters && <li className="mute">Nothing</li>}
          </ul>
        </div>
        <div>
          <h3>AI assistance</h3>
          <p className="small" style={{ margin: 0 }}>
            <span className={`chip ${c.ai.status}`}>{c.ai.status.replace(/_/g, " ")}</span>{" "}
            {c.ai.reason}
          </p>
          {c.ai.suggestions.map((s: any, k: number) => (
            <div key={k} className="small">
              <span className="mono">
                {s.function}({s.parameter}: {s.type})
              </span>{" "}
              {s.applied ? (
                <span className="chip new">applied · inferred</span>
              ) : (
                <span className="chip">not applied</span>
              )}{" "}
              <span className="mute">{s.rationale}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Verification({ v }: { v: any }) {
  if (!v) return <div className="panel mute">Verification has not run yet.</div>;
  const r = v.report;
  return (
    <div className="panel">
      <div className="row between">
        <h2>Verification evidence</h2>
        <span className="small mute">
          runner {r.runner.id} ({r.runner.isolated ? "isolated container" : "NOT isolated"}) ·
          TypeScript {r.typescriptVersion} · {when(v.created_at)}
        </span>
      </div>
      <p className="small mute" style={{ margin: 0 }}>
        Each dimension is reported on its own. Required to approve: {r.requiredGates.join(", ")}.
      </p>
      {r.checks.map((c: any) => (
        <div className="check" key={c.dimension}>
          <b>
            {c.dimension.replace(/_/g, " ")}
            {r.requiredGates.includes(c.dimension) && (
              <span className="small mute"> · required</span>
            )}
          </b>
          <span>
            <span className={`chip ${c.status}`}>{c.status.replace(/_/g, " ")}</span>
          </span>
          <span>
            {c.summary}
            {c.durationMs ? (
              <span className="small mute"> · {(c.durationMs / 1000).toFixed(1)}s</span>
            ) : null}
          </span>
          {c.details?.length > 0 && (
            <ul>
              {c.details.map((d: string, i: number) => (
                <li key={i} className="mono">
                  {d}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
      <h3>Which tests exercise which files</h3>
      <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
        {r.testCoverage.map((t: any) => (
          <li key={t.test}>
            <span className="mono">{t.test}</span> →{" "}
            {t.covers.length ? t.covers.join(", ") : <span className="mute">no changed file</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function History({ h, approvals }: { h: any[]; approvals: any[] }) {
  return (
    <div className="panel scroll">
      <h2>Approvals</h2>
      {approvals.map((a, i) => (
        <div key={i} className="small">
          <span className={`chip ${a.decision}`}>
            {a.kind} {a.decision}
          </span>{" "}
          by <b>{a.user_name}</b> {when(a.created_at)}
          {a.comment && <> · “{a.comment}”</>}
        </div>
      ))}
      {!approvals.length && <span className="mute small">None yet.</span>}
      <h2>Audit trail</h2>
      <table>
        <thead>
          <tr>
            <th>When</th>
            <th>Event</th>
            <th>Actor</th>
            <th>Detail</th>
          </tr>
        </thead>
        <tbody>
          {h.map((e, i) => (
            <tr key={i}>
              <td className="small">{when(e.created_at)}</td>
              <td className="mono small">{e.action}</td>
              <td className="small">{e.actor_id}</td>
              <td className="mono small mute">{JSON.stringify(e.data).slice(0, 160)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
