import { useState } from "react";
import { api } from "../api";
import { useApi, when } from "../hooks";
import { Failed, Head, Loading } from "../ui";

export function AuditPage() {
  const { data, error, reload } = useApi<any[]>("/audit-events");
  const [chain, setChain] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Head
        title="Audit trail"
        meta={[
          "Append-only. Each event's hash covers the one before it, so an edited record breaks the chain.",
        ]}
        aside={
          <button
            className="pri"
            aria-busy={busy}
            onClick={async () => {
              setBusy(true);
              try {
                setChain(await api("/audit-events/verify"));
              } finally {
                setBusy(false);
              }
            }}
          >
            Verify chain
          </button>
        }
      />
      {chain && (
        <div className={`notice ${chain.ok ? "ok" : "bad"}`} role="status">
          {chain.ok
            ? `The chain is intact across ${chain.events} events.`
            : `The chain breaks at event ${chain.brokenAt}: a record was edited or removed. Compare it with the WORM copy.`}
        </div>
      )}
      {error ? (
        <Failed message={`The audit trail didn't load: ${error}`} retry={reload} />
      ) : !data ? (
        <Loading label="Loading audit trail" />
      ) : data.length === 0 ? (
        <div className="group mute">
          Nothing has happened yet. Sign-ins, uploads, plans and approvals will be recorded here.
        </div>
      ) : (
        <section className="group flush scroll">
          <table>
            <thead>
              <tr>
                <th className="n">Event</th>
                <th>When</th>
                <th>What</th>
                <th>By</th>
                <th>On</th>
                <th>Hash</th>
              </tr>
            </thead>
            <tbody>
              {data.map((e) => (
                <tr key={e.seq}>
                  <td className="n">{e.seq}</td>
                  <td className="small nums">{when(e.created_at)}</td>
                  <td className="mono small">{e.action}</td>
                  <td className="small">{e.actor}</td>
                  <td className="mono small">{e.entity_id}</td>
                  <td className="mono small mute">{e.hash.slice(0, 12)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
