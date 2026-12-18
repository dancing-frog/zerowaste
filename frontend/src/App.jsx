import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cancelClaim, checkinBatch, claimBatch, createBatch, deliverBatch, fetchBatches } from "./api.js";
import TopBar from "./components/TopBar.jsx";
import VolunteerDispatch from "./components/VolunteerDispatch.jsx";
import HostPortal from "./components/HostPortal.jsx";
import ToastStack from "./components/ToastStack.jsx";
import { computeClockOffset, MS_PER_SECOND } from "./utils/core.js";

const ENABLE_DEMO_TOOLS = import.meta.env.VITE_ENABLE_DEMO_TOOLS === "true";
const POLL_MS = 5000;
const VOLUNTEER_KEY = "zerowaste:volunteerId";

const ConcurrencyArena = ENABLE_DEMO_TOOLS ? lazy(() => import("./demo/ConcurrencyArena.jsx")) : null;
const AwsProofDrawer = ENABLE_DEMO_TOOLS ? lazy(() => import("./demo/AwsProofDrawer.jsx")) : null;

function readInitialVolunteerId() {
  try {
    const saved = window.sessionStorage.getItem(VOLUNTEER_KEY);
    if (saved?.trim()) return saved;
  } catch { /* ignore storage restrictions */ }
  return "vol-priya";
}

export default function App() {
  const [activeTab, setActiveTab] = useState("dispatch");
  const [volunteerId, setVolunteerId] = useState(readInitialVolunteerId);
  const [batches, setBatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState(null);
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [localNowMs, setLocalNowMs] = useState(() => Date.now());
  const [busyByBatch, setBusyByBatch] = useState({});
  const [toasts, setToasts] = useState([]);
  const [demoPresets, setDemoPresets] = useState([]);

  const toastSeq = useRef(0);
  const includeHostRef = useRef(false);
  const includeHostFields = activeTab === "host";
  const nowMs = localNowMs + clockOffsetMs;

  useEffect(() => { includeHostRef.current = includeHostFields; }, [includeHostFields]);

  const tabs = useMemo(() => {
    const list = [
      { id: "dispatch", label: "Volunteer Dispatch" },
      { id: "host", label: "Host Portal" },
    ];
    if (ENABLE_DEMO_TOOLS) list.push({ id: "arena", label: "Concurrency Arena" });
    return list;
  }, []);

  useEffect(() => {
    if (!ENABLE_DEMO_TOOLS) return undefined;
    let cancelled = false;
    import("./demo/demoPresets.js")
      .then((m) => { if (!cancelled && Array.isArray(m.DEMO_PRESETS)) setDemoPresets(m.DEMO_PRESETS); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setLocalNowMs(Date.now()), MS_PER_SECOND);
    return () => window.clearInterval(id);
  }, []);

  const dismissToast = useCallback((id) => setToasts((p) => p.filter((t) => t.id !== id)), []);
  const pushToast = useCallback((toast) => {
    const id = `toast-${++toastSeq.current}`;
    setToasts((p) => [{ id, ...toast }, ...p].slice(0, 5));
    window.setTimeout(() => setToasts((p) => p.filter((t) => t.id !== id)), 6000);
  }, []);

  const handleVolunteerChange = useCallback((val) => {
    setVolunteerId(val);
    try { window.sessionStorage.setItem(VOLUNTEER_KEY, val); } catch { /* ignore */ }
  }, []);

  const refreshBatches = useCallback(async (opts = {}) => {
    const wantHost = typeof opts.includeHostFields === "boolean" ? opts.includeHostFields : includeHostRef.current;
    setIsSyncing(true);
    const res = await fetchBatches({ includeHostFields: wantHost, limit: 50 });
    setIsSyncing(false);
    setLoading(false);
    if (res.ok && Array.isArray(res.data?.batches)) {
      setBatches(res.data.batches);
      setClockOffsetMs(computeClockOffset(res.data.serverTime));
      setLastSyncedAt(Date.now());
      setSyncError(null);
    } else {
      setSyncError(res.error || "Unable to sync with ZeroWaste API");
    }
    return res;
  }, []);

  useEffect(() => {
    const initTimer = window.setTimeout(() => refreshBatches({ includeHostFields }), 0);
    const pollId = window.setInterval(() => { if (!document.hidden) refreshBatches({ includeHostFields }); }, POLL_MS);
    const onVis = () => { if (!document.hidden) refreshBatches({ includeHostFields }); };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(pollId);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [includeHostFields, refreshBatches]);

  const runBatchAction = useCallback(
    async ({ batchId, busyKey, call, okToast, errToast }) => {
      setBusyByBatch((p) => ({ ...p, [batchId]: busyKey }));
      const res = await call();
      setBusyByBatch((p) => { const n = { ...p }; delete n[batchId]; return n; });
      pushToast(res.ok ? okToast(res) : errToast(res));
      await refreshBatches();
      return res.ok;
    },
    [pushToast, refreshBatches]
  );

  const handleCreateBatch = useCallback(
    async (payload) => {
      const res = await createBatch(payload);
      if (res.ok && res.data?.batch) {
        pushToast({ status: res.status, tone: "success", title: `Batch created for ${res.data.batch.venueName}`, detail: `Pickup PIN ${res.data.batch.pickupCode} generated and SNS alert sent.` });
        await refreshBatches({ includeHostFields: true });
      } else {
        pushToast({ status: res.status, tone: "error", title: "Batch creation rejected", detail: res.error || "Check input fields and coordinates." });
      }
      return res;
    },
    [pushToast, refreshBatches]
  );

  const handleClaim = useCallback(
    async (batchId, items) => {
      const actor = volunteerId.trim();
      if (!actor) {
        pushToast({ status: 400, tone: "error", title: "Volunteer ID required", detail: "Enter a volunteer ID in the top bar before claiming." });
        return false;
      }
      return runBatchAction({
        batchId,
        busyKey: "claim",
        call: () => claimBatch({ batchId, volunteerId: actor, items }),
        okToast: (r) => ({ status: r.status, tone: "success", title: `Reserved ${r.data?.claim?.traysCount ?? ""} trays as ${actor}`, detail: "Head to the venue and enter the host's 4-digit PIN before your timer expires." }),
        errToast: (r) => ({ status: r.status, tone: r.status === 409 ? "error" : "warn", title: r.status === 409 ? "Claim conflict blocked" : "Claim failed", detail: r.error || "Unable to claim the selected trays." }),
      });
    },
    [volunteerId, pushToast, runBatchAction]
  );

  const handleCancel = useCallback(
    (batchId, claimId) =>
      runBatchAction({
        batchId,
        busyKey: `cancel:${claimId}`,
        call: () => cancelClaim({ batchId, volunteerId: volunteerId.trim(), claimId }),
        okToast: (r) => ({ status: r.status, tone: "success", title: "Claim released early", detail: "Your reserved trays were refunded to the pool and an SNS re-alert was sent." }),
        errToast: (r) => ({ status: r.status, tone: r.status === 403 ? "warn" : "error", title: "Could not release claim", detail: r.error || "Unable to cancel claim." }),
      }),
    [volunteerId, runBatchAction]
  );

  const handleCheckin = useCallback(
    (batchId, claimId, pickupCode) =>
      runBatchAction({
        batchId,
        busyKey: `checkin:${claimId}`,
        call: () => checkinBatch({ batchId, volunteerId: volunteerId.trim(), claimId, pickupCode }),
        okToast: (r) => ({ status: r.status, tone: "success", title: "Checked in at venue", detail: "Pickup verified by PIN. Your no-show auto-release timer is now cancelled." }),
        errToast: (r) => ({ status: r.status, tone: r.status === 403 ? "warn" : "error", title: r.status === 403 ? "Check-in denied" : "Check-in failed", detail: r.error || "Verify the 4-digit venue pickup PIN." }),
      }),
    [volunteerId, runBatchAction]
  );

  const handleDeliver = useCallback(
    (batchId, claimId) =>
      runBatchAction({
        batchId,
        busyKey: `deliver:${claimId}`,
        call: () => deliverBatch({ batchId, volunteerId: volunteerId.trim(), claimId }),
        okToast: (r) => ({ status: r.status, tone: "success", title: "Claim marked delivered", detail: "Food rescue complete and logged in the batch audit trail." }),
        errToast: (r) => ({ status: r.status, tone: r.status === 403 ? "warn" : "error", title: "Delivery update rejected", detail: r.error || "Unable to mark claim delivered." }),
      }),
    [volunteerId, runBatchAction]
  );

  return (
    <div className="app-shell">
      <TopBar
        tabs={tabs}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        volunteerId={volunteerId}
        onChangeVolunteerId={handleVolunteerChange}
        lastSyncedAt={lastSyncedAt}
        isSyncing={isSyncing}
        syncError={syncError}
        localNowMs={localNowMs}
        onManualRefresh={() => refreshBatches({ includeHostFields })}
        onPushToast={pushToast}
      />
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
      <main className={`app-main ${ENABLE_DEMO_TOOLS ? "" : "app-main--no-drawer"}`}>
        {syncError && (
          <div className="inline-banner inline-banner--error" role="alert">
            <span>Live sync paused: {syncError}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => refreshBatches({ includeHostFields })}>Retry Now</button>
          </div>
        )}
        {activeTab === "dispatch" && (
          <VolunteerDispatch batches={batches} loading={loading} nowMs={nowMs} volunteerId={volunteerId} busyByBatch={busyByBatch} onClaim={handleClaim} onCancel={handleCancel} onCheckin={handleCheckin} onDeliver={handleDeliver} />
        )}
        {activeTab === "host" && (
          <HostPortal batches={batches} loading={loading} nowMs={nowMs} presets={ENABLE_DEMO_TOOLS ? demoPresets : []} onCreateBatch={handleCreateBatch} onPushToast={pushToast} />
        )}
        {activeTab === "arena" && ENABLE_DEMO_TOOLS && ConcurrencyArena && (
          <Suspense fallback={<div className="lazy-fallback">Loading Concurrency Arena...</div>}>
            <ConcurrencyArena batches={batches} onRefreshBatches={() => refreshBatches({ includeHostFields: false })} onPushToast={pushToast} />
          </Suspense>
        )}
      </main>
      {ENABLE_DEMO_TOOLS && AwsProofDrawer && (
        <Suspense fallback={null}><AwsProofDrawer lastSyncedAt={lastSyncedAt} /></Suspense>
      )}
    </div>
  );
}
