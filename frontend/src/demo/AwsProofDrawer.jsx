import { useEffect, useState } from "react";
import { getRecentApiTraces, subscribeApiTrace } from "../api.js";
import { formatTimestamp, shortArnId } from "../utils/core.js";
import "./demo.css";

const MAX_TRACES = 8;
const pillMod = (s) => (s >= 200 && s < 300 ? "ok" : s === 403 ? "warn" : "err");

export default function AwsProofDrawer({ lastSyncedAt }) {
  const [expanded, setExpanded] = useState(false);
  const [traces, setTraces] = useState(() => getRecentApiTraces().slice(0, MAX_TRACES));
  const [totalCalls, setTotalCalls] = useState(() => getRecentApiTraces().length);

  useEffect(() => subscribeApiTrace((entry) => {
    setTotalCalls((n) => n + 1);
    setTraces((prev) => [entry, ...prev.filter((t) => t.id !== entry.id)].slice(0, MAX_TRACES));
  }), []);

  const latest = traces[0] || null;
  return (
    <aside className="proof-drawer" aria-label="AWS Live Trace">
      <div className="proof-drawer__bar">
        <button type="button" className="proof-drawer__toggle" onClick={() => setExpanded((e) => !e)} aria-expanded={expanded}>
          <span>AWS Live Trace</span><span className="proof-drawer__count">{totalCalls} calls</span>
          <span className="mono" style={{ fontSize: "11px", color: "var(--ink-slate-muted)" }}>{expanded ? "Collapse" : "Expand"}</span>
        </button>
        <div className="proof-drawer__meta">
          <span>GSI: BatchesByCreatedAt</span>
          <span>Sync: {formatTimestamp(lastSyncedAt)}</span>
          {latest?.meta?.principal && <span>JWT: {latest.meta.principal}</span>}
          {latest && <span>Last: {latest.method} HTTP {latest.status || "ERR"} ({latest.durationMs} ms)</span>}
        </div>
      </div>
      {expanded && (
        <div className="proof-drawer__body">
          {!traces.length ? <p className="mono" style={{ fontSize: "12px", color: "var(--ink-slate-muted)" }}>Waiting for live API requests...</p> : (
            <table className="trace-table">
              <thead><tr><th>Time</th><th>Principal</th><th>Method</th><th>Route</th><th>Status</th><th>Latency</th><th>AWS Proof / Step Functions</th></tr></thead>
              <tbody>
                {traces.map((t) => {
                  const expiryId = shortArnId(t.meta?.expiryExecutionArn), noShowId = shortArnId(t.meta?.noShowExecutionArn);
                  return (
                    <tr key={t.id}>
                      <td>{formatTimestamp(t.at)}</td>
                      <td>{t.meta?.principal || "anon"}</td>
                      <td>{t.method}</td>
                      <td>{t.path}</td>
                      <td><span className={`trace-pill trace-pill--${pillMod(t.status)}`}>{t.status > 0 ? `HTTP ${t.status}` : "NET ERR"}</span></td>
                      <td>{t.durationMs} ms</td>
                      <td>
                        {expiryId && <span className="trace-exec">Expiry SFN: {expiryId}</span>}
                        {noShowId && <span className="trace-exec">No-Show SFN: {noShowId}</span>}
                        {!expiryId && !noShowId && (t.meta?.count !== undefined ? `GSI query (${t.meta.count} rows)` : t.meta?.error || "DynamoDB ap-southeast-2")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </aside>
  );
}
