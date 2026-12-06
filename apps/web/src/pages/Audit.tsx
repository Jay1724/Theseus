import { useState } from "react";
import { api } from "../api";
import { useApi, when } from "../hooks";

export function AuditPage() {
  const { data } = useApi<any[]>("/audit-events");
  const [chain, setChain] = useState<any>(null);
  return (
    <>
      <div className="row between">
        <div>
          <h1>Audit trail</h1>
          <p className="mute" style={{ margin: "6px 0 0" }}>
            Append-only and hash-chained: each event's hash covers the one before it.
          </p>
        </div>
        <button className="pri" onClick={async () => setChain(await api("/audit-events/verify"))}>
          Verify chain
        </button>
      </div>
      {chain && (
        <div className={`banner ${chain.ok ? "ok" : "err"}`}>
          {chain.ok
            ? `Chain intact across ${chain.events} events.`
            : `Chain broken at event ${chain.brokenAt}. A record was altered or removed.`}
        </div>
      )}
      <div className="panel scroll">
        <table>
          <thead>
            <tr>
              <th className="n">#</th>
              <th>When</th>
              <th>Event</th>
              <th>Actor</th>
              <th>Entity</th>
              <th>Hash</th>
            </tr>
          </thead>
          <tbody>
            {data?.map((e) => (
              <tr key={e.seq}>
                <td className="n">{e.seq}</td>
                <td className="small">{when(e.created_at)}</td>
                <td className="mono small">{e.action}</td>
                <td className="small">{e.actor}</td>
                <td className="mono small">
                  {e.entity_type}/{e.entity_id}
                </td>
                <td className="mono small mute">{e.hash.slice(0, 12)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
