import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  cancelClaim,
  checkinBatch,
  claimBatch,
  createBatch,
  deliverBatch,
  fetchBatches,
} from "./api.js";
import TopBar from "./components/TopBar.jsx";
import VolunteerDispatch from "./components/VolunteerDispatch.jsx";
import HostPortal from "./components/HostPortal.jsx";
import ToastStack from "./components/ToastStack.jsx";
import { computeClockOffset } from "./utils/time.js";

const ENABLE_DEMO_TOOLS = import.meta.env.VITE_ENABLE_DEMO_TOOLS === "true";
const POLL_INTERVAL_MS = 5000;
const VOLUNTEER_STORAGE_KEY = "zerowaste:volunteerId";

const ConcurrencyArena = ENABLE_DEMO_TOOLS
  ? lazy(() => import("./demo/ConcurrencyArena.jsx"))
  : null;
const AwsProofDrawer = ENABLE_DEMO_TOOLS
  ? lazy(() => import("./demo/AwsProofDrawer.jsx"))
  : null;

function readInitialVolunteerId() {
  try {
    const saved = window.sessionStorage.getItem(VOLUNTEER_STORAGE_KEY);
    if (saved && saved.trim()) {
      return saved;
    }
  } catch {
    // Ignore sessionStorage restrictions.
  }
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

  const toastIdRef = useRef(0);
  const activeTabRef = useRef(activeTab);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  const includeHostFields = activeTab === "host";
  const nowMs = localNowMs + clockOffsetMs;

  const tabs = useMemo(() => {
    const base = [
      { id: "dispatch", label: "Volunteer Dispatch" },
      { id: "host", label: "Host Portal" },
    ];
    if (ENABLE_DEMO_TOOLS) {
      base.push({ id: "arena", label: "Concurrency Arena" });
    }
    return base;
  }, []);

  // Dynamically load optional demo presets ONLY when VITE_ENABLE_DEMO_TOOLS === "true"
  useEffect(() => {
    if (!ENABLE_DEMO_TOOLS) {
      return undefined;
    }
    let cancelled = false;
    import("./demo/demoPresets.js")
      .then((mod) => {
        if (!cancelled && Array.isArray(mod.DEMO_PRESETS)) {
          setDemoPresets(mod.DEMO_PRESETS);
        }
      })
      .catch(() => {
        // Keep production host portal clean even if demo folder is absent.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist active volunteer identity per browser tab (sessionStorage)
  const handleChangeVolunteerId = useCallback((nextValue) => {
    setVolunteerId(nextValue);
    try {
      window.sessionStorage.setItem(VOLUNTEER_STORAGE_KEY, nextValue);
    } catch {
      // Ignore storage errors.
    }
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback((toast) => {
    toastIdRef.current += 1;
    const id = `toast-${toastIdRef.current}`;
    setToasts((prev) => [{ id, ...toast }, ...prev].slice(0, 5));
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 6000);
  }, []);

  // Smooth 1-second local clock tick for live server-synced countdowns
  useEffect(() => {
    const timer = window.setInterval(() => {
      setLocalNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const refreshBatches = useCallback(async (overrideIncludeHost) => {
    const wantHostFields =
      typeof overrideIncludeHost === "boolean"
        ? overrideIncludeHost
        : activeTabRef.current === "host";

    setIsSyncing(true);
    const res = await fetchBatches({ includeHostFields: wantHostFields, limit: 50 });
    setIsSyncing(false);
    setLoading(false);

    if (res.ok && res.data && Array.isArray(res.data.batches)) {
      setBatches(res.data.batches);
      setClockOffsetMs(computeClockOffset(res.data.serverTime));
      setLastSyncedAt(Date.now());
      setSyncError(null);
    } else {
      setSyncError(res.error || "Unable to sync with ZeroWaste API");
    }
    return res;
  }, []);

  // Immediate refresh on mount and whenever host-field scope changes, plus 5s visibility-aware polling
  useEffect(() => {
    const initTimer = window.setTimeout(() => {
      refreshBatches(includeHostFields);
    }, 0);

    const intervalId = window.setInterval(() => {
      if (!document.hidden) {
        refreshBatches(includeHostFields);
      }
    }, POLL_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        refreshBatches(includeHostFields);
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [includeHostFields, refreshBatches]);

  const setBatchBusy = useCallback((batchId, actionName) => {
    setBusyByBatch((prev) => {
      if (!actionName) {
        const next = { ...prev };
        delete next[batchId];
        return next;
      }
      return { ...prev, [batchId]: actionName };
    });
  }, []);

  const handleCreateBatch = useCallback(
    async (payload) => {
      const res = await createBatch(payload);
      if (res.ok && res.data?.batch) {
        pushToast({
          status: res.status,
          tone: "success",
          title: `Batch created for ${res.data.batch.venueName}`,
          detail: `Pickup PIN ${res.data.batch.pickupCode} generated and SNS alert sent.`,
        });
        await refreshBatches(true);
      } else {
        pushToast({
          status: res.status,
          tone: "error",
          title: "Batch creation rejected",
          detail: res.error || "Check input fields and coordinates.",
        });
      }
      return res;
    },
    [pushToast, refreshBatches]
  );

  const handleClaim = useCallback(
    async (batchId, items) => {
      const actor = volunteerId.trim();
      if (!actor) {
        pushToast({
          status: 400,
          tone: "error",
          title: "Volunteer ID required",
          detail: "Enter a volunteer ID in the top bar before claiming.",
        });
        return false;
      }

      setBatchBusy(batchId, "claim");
      const res = await claimBatch(batchId, actor, items);
      setBatchBusy(batchId, null);

      if (res.ok) {
        const trays = res.data?.claim?.traysCount ?? "";
        pushToast({
          status: res.status,
          tone: "success",
          title: `Reserved ${trays} trays as ${actor}`,
          detail: "Head to the venue and enter the host's 4-digit PIN before your timer expires.",
        });
        await refreshBatches();
        return true;
      }

      pushToast({
        status: res.status,
        tone: res.status === 409 ? "error" : "warn",
        title: res.status === 409 ? "Claim conflict blocked" : "Claim failed",
        detail: res.error || "Unable to claim the selected trays.",
      });
      await refreshBatches();
      return false;
    },
    [volunteerId, pushToast, refreshBatches, setBatchBusy]
  );

  const handleCancel = useCallback(
    async (batchId, claimId) => {
      const actor = volunteerId.trim();
      setBatchBusy(batchId, `cancel:${claimId}`);
      const res = await cancelClaim(batchId, actor, claimId);
      setBatchBusy(batchId, null);

      if (res.ok) {
        pushToast({
          status: res.status,
          tone: "success",
          title: "Claim released early",
          detail: "Your reserved trays were refunded to the pool and an SNS re-alert was sent.",
        });
      } else {
        pushToast({
          status: res.status,
          tone: res.status === 403 ? "warn" : "error",
          title: "Could not release claim",
          detail: res.error || "Unable to cancel claim.",
        });
      }
      await refreshBatches();
    },
    [volunteerId, pushToast, refreshBatches, setBatchBusy]
  );

  const handleCheckin = useCallback(
    async (batchId, claimId, pickupCode) => {
      const actor = volunteerId.trim();
      setBatchBusy(batchId, `checkin:${claimId}`);
      const res = await checkinBatch(batchId, actor, claimId, pickupCode);
      setBatchBusy(batchId, null);

      if (res.ok) {
        pushToast({
          status: res.status,
          tone: "success",
          title: "Checked in at venue",
          detail: "Pickup verified by PIN. Your no-show auto-release timer is now cancelled.",
        });
        await refreshBatches();
        return true;
      }

      pushToast({
        status: res.status,
        tone: res.status === 403 ? "warn" : "error",
        title: res.status === 403 ? "Check-in denied" : "Check-in failed",
        detail: res.error || "Verify the 4-digit venue pickup PIN.",
      });
      await refreshBatches();
      return false;
    },
    [volunteerId, pushToast, refreshBatches, setBatchBusy]
  );

  const handleDeliver = useCallback(
    async (batchId, claimId) => {
      const actor = volunteerId.trim();
      setBatchBusy(batchId, `deliver:${claimId}`);
      const res = await deliverBatch(batchId, actor, claimId);
      setBatchBusy(batchId, null);

      if (res.ok) {
        pushToast({
          status: res.status,
          tone: "success",
          title: "Claim marked delivered",
          detail: "Food rescue complete and logged in the batch audit trail.",
        });
      } else {
        pushToast({
          status: res.status,
          tone: res.status === 403 ? "warn" : "error",
          title: "Delivery update rejected",
          detail: res.error || "Unable to mark claim delivered.",
        });
      }
      await refreshBatches();
    },
    [volunteerId, pushToast, refreshBatches, setBatchBusy]
  );

  return (
    <div className="app-shell">
      <TopBar
        tabs={tabs}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        volunteerId={volunteerId}
        onChangeVolunteerId={handleChangeVolunteerId}
        lastSyncedAt={lastSyncedAt}
        isSyncing={isSyncing}
        syncError={syncError}
        localNowMs={localNowMs}
        onManualRefresh={() => refreshBatches(includeHostFields)}
        onPushToast={pushToast}
      />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />

      <main className={`app-main ${ENABLE_DEMO_TOOLS ? "" : "app-main--no-drawer"}`}>
        {syncError && (
          <div className="inline-banner inline-banner--error" role="alert">
            <span>Live sync paused: {syncError}</span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => refreshBatches(includeHostFields)}
            >
              Retry Now
            </button>
          </div>
        )}

        {activeTab === "dispatch" && (
          <VolunteerDispatch
            batches={batches}
            loading={loading}
            nowMs={nowMs}
            volunteerId={volunteerId}
            busyByBatch={busyByBatch}
            onClaim={handleClaim}
            onCancel={handleCancel}
            onCheckin={handleCheckin}
            onDeliver={handleDeliver}
          />
        )}

        {activeTab === "host" && (
          <HostPortal
            batches={batches}
            loading={loading}
            nowMs={nowMs}
            presets={ENABLE_DEMO_TOOLS ? demoPresets : []}
            onCreateBatch={handleCreateBatch}
            onPushToast={pushToast}
          />
        )}

        {activeTab === "arena" && ENABLE_DEMO_TOOLS && ConcurrencyArena && (
          <Suspense fallback={<div className="lazy-fallback">Loading Concurrency Arena...</div>}>
            <ConcurrencyArena
              batches={batches}
              onRefreshBatches={() => refreshBatches(false)}
              onPushToast={pushToast}
            />
          </Suspense>
        )}
      </main>

      {ENABLE_DEMO_TOOLS && AwsProofDrawer && (
        <Suspense fallback={null}>
          <AwsProofDrawer lastSyncedAt={lastSyncedAt} />
        </Suspense>
      )}
    </div>
  );
}
