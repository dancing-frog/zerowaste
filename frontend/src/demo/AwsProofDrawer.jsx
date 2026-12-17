import { useEffect, useState } from "react";
import { getRecentApiTraces, subscribeApiTrace } from "../api.js";
import { formatTimestamp } from "../utils/time.js";
import "./demo.css";

function shortExecId(arn) {
  if (typeof arn !== "string" || !arn) {
    return null;
  }
  const parts = arn.split(":");
  return parts[parts.length - 1] || arn;
}

function getStatusPillClass(status) {
  if (status >= 200 && status < 300) {
    return "trace-pill trace-pill--ok";
  }
  if (status === 403) {
    return "trace-pill trace-pill--warn";
  }
  return "trace-pill trace-pill--err";
}

export default function AwsProofDrawer({ lastSyncedAt }) {
  const [expanded, setExpanded] = useState(false);
  const [traces, setTraces] = useState(() => getRecentApiTraces().slice(0, 8));
  const [totalCalls, setTotalCalls] = useState(() => getRecentApiTraces().length);

  useEffect(() => {
    const unsubscribe = subscribeApiTrace((entry) => {
      setTotalCalls((count) => count + 1);
      setTraces((prev) => [entry, ...prev.filter((item) => item.id !== entry.id)].slice(0, 8));
    });
    return unsubscribe;
  }, []);

  const latest = traces[0] || null;

  return (
    <aside className="proof-drawer" aria-label="AWS Live Trace">
      <div className="proof-drawer__bar">
        <button
          type="button"
          className="proof-drawer__toggle"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
        >
          <span>AWS Live Trace</span>
          <span className="proof-drawer__count">{totalCalls} calls</span>
          <span className="mono" style={{ fontSize: "11px", color: "var(--ink-slate-muted)" }}>
            {expanded ? "Collapse" : "Expand"}
          </span>
        </button>

        <div className="proof-drawer__meta">
          <span>GSI: BatchesByCreatedAt</span>
          <span>Sync: {formatTimestamp(lastSyncedAt)}</span>
          {latest && (
            <span>
              Last: {latest.method} HTTP {latest.status || "ERR"} ({latest.durationMs} ms)
            </span>
          )}
        </div>
      </div>

      {expanded && (
        <div className="proof-drawer__body">
          {traces.length === 0 ? (
            <p className="mono" style={{ fontSize: "12px", color: "var(--ink-slate-muted)" }}>
              Waiting for live API requests...
            </p>
          ) : (
            <table className="trace-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Method</th>
                  <th>Route</th>
                  <th>Status</th>
                  <th>Latency</th>
                  <th>AWS Proof / Step Functions</th>
                </tr>
              </thead>
              <tbody>
                {traces.map((trace) => {
                  const expiryId = shortExecId(trace.meta?.expiryExecutionArn);
                  const noShowId = shortExecId(trace.meta?.noShowExecutionArn);
                  return (
                    <tr key={trace.id}>
                      <td>{formatTimestamp(trace.at)}</td>
                      <td>{trace.method}</td>
                      <td>{trace.path}</td>
                      <td>
                        <span className={getStatusPillClass(trace.status)}>
                          {trace.status > 0 ? `HTTP ${trace.status}` : "NET ERR"}
                        </span>
                      </td>
                      <td>{trace.durationMs} ms</td>
                      <td>
                        {expiryId && (
                          <span className="trace-exec">Expiry SFN: {expiryId}</span>
                        )}
                        {noShowId && (
                          <span className="trace-exec">No-Show SFN: {noShowId}</span>
                        )}
                        {!expiryId && !noShowId && trace.meta?.count !== undefined && (
                          <span>GSI query ({trace.meta.count} rows)</span>
                        )}
                        {!expiryId && !noShowId && trace.meta?.error && (
                          <span>{trace.meta.error}</span>
                        )}
                        {!expiryId &&
                          !noShowId &&
                          trace.meta?.count === undefined &&
                          !trace.meta?.error && <span>DynamoDB ap-southeast-2</span>}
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
