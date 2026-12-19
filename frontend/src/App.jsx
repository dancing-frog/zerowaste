import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { cancelClaim, checkinBatch, claimBatch, createBatch, deliverBatch, fetchBatches } from "./api.js";
import { AUTH_ROLES, clearSession, loadSession, saveSession } from "./auth.js";
import AuthModal from "./components/AuthModal.jsx";
import LandingPage from "./components/LandingPage.jsx";
import TopBar from "./components/TopBar.jsx";
import VolunteerDispatch from "./components/VolunteerDispatch.jsx";
import HostPortal from "./components/HostPortal.jsx";
import ToastStack from "./components/ToastStack.jsx";
import { computeClockOffset, MS_PER_SECOND, resolveAppRoute } from "./utils/core.js";

const ENABLE_DEMO_TOOLS = import.meta.env.VITE_ENABLE_DEMO_TOOLS === "true";
const POLL_MS = 5000;
const DemoControlBar = ENABLE_DEMO_TOOLS ? lazy(() => import("./demo/DemoControlBar.jsx")) : null;
const ConcurrencyArena = ENABLE_DEMO_TOOLS ? lazy(() => import("./demo/ConcurrencyArena.jsx")) : null;
const AwsProofDrawer = ENABLE_DEMO_TOOLS ? lazy(() => import("./demo/AwsProofDrawer.jsx")) : null;
const loadDemoAuth = () => (ENABLE_DEMO_TOOLS ? import("./demo/demoAuth.js") : Promise.resolve(null));

const DEMO_ACCOUNTS = new Set(["demo-host", "vol-priya", "vol-rohan", "vol-aarav", "vol-meera"]);
const roleToTab = (role) => (role === AUTH_ROLES.HOSTS ? "host" : "volunteer");

export default function App() {
  const [route, setRoute] = useState(() => resolveAppRoute(window.location.pathname));
  const [session, setSession] = useState(() => loadSession());
  const [demoActive, setDemoActive] = useState(() => ENABLE_DEMO_TOOLS && Boolean(loadSession()?.username && DEMO_ACCOUNTS.has(loadSession().username)));
  const [demoLoading, setDemoLoading] = useState(false);
  const [activeTab, setActiveTab] = useState(() => roleToTab(loadSession()?.role));
  const [authModal, setAuthModal] = useState(null);
  const [batches, setBatches] = useState([]);
  const [loading, setLoading] = useState(true), [isSyncing, setIsSyncing] = useState(false), [syncError, setSyncError] = useState(null);
  const [lastSyncedAt, setLastSyncedAt] = useState(null), [clockOffsetMs, setClockOffsetMs] = useState(0), [localNowMs, setLocalNowMs] = useState(() => Date.now());
  const [busyByBatch, setBusyByBatch] = useState({}), [toasts, setToasts] = useState([]);

  const toastSeq = useRef(0), includeHostRef = useRef(false), realSessionRef = useRef(null), demoVolRef = useRef("vol-priya");
  const isAppRoute = route === "/app";
  const showDemoUi = ENABLE_DEMO_TOOLS && demoActive && Boolean(session);
  const effectiveTab = showDemoUi ? activeTab : roleToTab(session?.role);
  const includeHostFields = effectiveTab === "host" && session?.role === AUTH_ROLES.HOSTS;
  const nowMs = localNowMs + clockOffsetMs;

  useEffect(() => { includeHostRef.current = includeHostFields; }, [includeHostFields]);
  useEffect(() => {
    const onPop = () => setRoute(resolveAppRoute(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = useCallback((nextPath) => {
    const target = resolveAppRoute(nextPath);
    if (window.location.pathname !== target) window.history.pushState({}, "", target);
    setRoute(target);
  }, []);

  const dismissToast = useCallback((id) => setToasts((p) => p.filter((t) => t.id !== id)), []);
  const pushToast = useCallback((toast) => {
    const id = `toast-${++toastSeq.current}`;
    setToasts((p) => [{ id, ...toast }, ...p].slice(0, 5));
    window.setTimeout(() => setToasts((p) => p.filter((t) => t.id !== id)), 6000);
  }, []);

  const signIntoDemoAccount = useCallback(async (username, nextTab) => {
    if (!ENABLE_DEMO_TOOLS) return false;
    setDemoLoading(true);
    try {
      const mod = await loadDemoAuth();
      const res = await mod.getDemoSession(username);
      if (!res?.ok || !res.session) {
        pushToast({ status: 401, tone: "error", title: "Demo sign-in failed", detail: res?.error || "Could not sign into Cognito demo account." });
        return false;
      }
      saveSession(res.session);
      setSession(res.session);
      if (username !== "demo-host") demoVolRef.current = username;
      if (nextTab) setActiveTab(nextTab);
      setDemoActive(true);
      setSyncError(null);
      return true;
    } finally {
      setDemoLoading(false);
    }
  }, [pushToast]);

  const handleAuthenticated = useCallback((nextSession) => {
    realSessionRef.current = DEMO_ACCOUNTS.has(nextSession.username) ? null : nextSession;
    setSession(nextSession);
    setDemoActive(false);
    setActiveTab(roleToTab(nextSession.role));
    setAuthModal(null);
    setSyncError(null);
    navigate("/app");
  }, [navigate]);

  const handleSignOut = useCallback(() => {
    clearSession();
    realSessionRef.current = null;
    setSession(null);
    setDemoActive(false);
    setBatches([]);
    setSyncError(null);
    setLastSyncedAt(null);
    navigate("/");
  }, [navigate]);

  const handleOpenAuth = useCallback((mode = "signin", intent = "volunteer") => {
    if (session) { setActiveTab(demoActive ? activeTab : roleToTab(session.role)); navigate("/app"); return; }
    setAuthModal({ mode, role: intent === "host" ? AUTH_ROLES.HOSTS : AUTH_ROLES.VOLUNTEERS });
  }, [session, demoActive, activeTab, navigate]);

  const handleEnterDemo = useCallback(async (intent = "volunteer") => {
    if (!ENABLE_DEMO_TOOLS) return handleOpenAuth("signin", intent);
    if (session && !DEMO_ACCOUNTS.has(session.username)) realSessionRef.current = session;
    const isHostIntent = intent === "host";
    const ok = await signIntoDemoAccount(isHostIntent ? "demo-host" : demoVolRef.current, isHostIntent ? "host" : "volunteer");
    if (ok) { setAuthModal(null); navigate("/app"); }
  }, [session, signIntoDemoAccount, handleOpenAuth, navigate]);

  const handleEnterApp = useCallback((intent = "volunteer") => {
    if (session) {
      if (!demoActive) setActiveTab(roleToTab(session.role));
      navigate("/app");
      return;
    }
    setAuthModal({ mode: "signin", role: intent === "host" ? AUTH_ROLES.HOSTS : AUTH_ROLES.VOLUNTEERS });
  }, [session, demoActive, navigate]);

  const handleToggleDemo = useCallback(async () => {
    if (!ENABLE_DEMO_TOOLS || demoLoading) return;
    if (demoActive) {
      setDemoActive(false);
      const savedReal = realSessionRef.current;
      if (savedReal && Date.now() < savedReal.expiresAt) {
        saveSession(savedReal);
        setSession(savedReal);
        setActiveTab(roleToTab(savedReal.role));
      } else {
        clearSession();
        realSessionRef.current = null;
        setSession(null);
        setBatches([]);
      }
      return;
    }
    if (session && !DEMO_ACCOUNTS.has(session.username)) realSessionRef.current = session;
    const targetTab = effectiveTab === "host" ? "host" : "volunteer";
    await signIntoDemoAccount(targetTab === "host" ? "demo-host" : demoVolRef.current, targetTab);
  }, [demoActive, demoLoading, session, effectiveTab, signIntoDemoAccount]);

  const handleDemoSelectTab = useCallback(async (nextTab) => {
    if (!ENABLE_DEMO_TOOLS || demoLoading) return;
    if (nextTab === "host") {
      await signIntoDemoAccount("demo-host", "host");
      return;
    }
    if (nextTab === "volunteer") {
      if (session?.role !== AUTH_ROLES.VOLUNTEERS || !DEMO_ACCOUNTS.has(session?.username)) {
        await signIntoDemoAccount(demoVolRef.current, "volunteer");
      } else setActiveTab("volunteer");
      return;
    }
    setActiveTab("arena");
  }, [demoLoading, session, signIntoDemoAccount]);

  const handleDemoSwitchVolunteer = useCallback(async (username) => {
    if (!ENABLE_DEMO_TOOLS || demoLoading) return;
    await signIntoDemoAccount(username, "volunteer");
  }, [demoLoading, signIntoDemoAccount]);

  useEffect(() => {
    if (!isAppRoute || !session) return undefined;
    const id = window.setInterval(() => setLocalNowMs(Date.now()), MS_PER_SECOND);
    return () => window.clearInterval(id);
  }, [isAppRoute, session]);

  const refreshBatches = useCallback(async (opts = {}) => {
    const wantHost = typeof opts.includeHostFields === "boolean" ? opts.includeHostFields : includeHostRef.current;
    setIsSyncing(true);
    const res = await fetchBatches({ includeHostFields: wantHost, limit: 50 });
    setIsSyncing(false); setLoading(false);
    if (res.ok && Array.isArray(res.data?.batches)) {
      setBatches(res.data.batches); setClockOffsetMs(computeClockOffset(res.data.serverTime)); setLastSyncedAt(Date.now()); setSyncError(null);
    } else if (res.status === 401) {
      clearSession();
      setSession(null);
      setDemoActive(false);
      setSyncError("Session expired. Sign in to continue.");
    } else setSyncError(res.error || "Unable to sync with ZeroWaste API");
    return res;
  }, []);

  useEffect(() => {
    if (!isAppRoute || !session) return undefined;
    const syncVisible = () => { if (!document.hidden) refreshBatches({ includeHostFields }); };
    const initTimer = window.setTimeout(() => refreshBatches({ includeHostFields }), 0);
    const pollId = window.setInterval(syncVisible, POLL_MS);
    document.addEventListener("visibilitychange", syncVisible);
    return () => { window.clearTimeout(initTimer); window.clearInterval(pollId); document.removeEventListener("visibilitychange", syncVisible); };
  }, [isAppRoute, session, includeHostFields, refreshBatches]);

  const runBatchAction = useCallback(async ({ batchId, busyKey, call, okToast, errToast }) => {
    setBusyByBatch((p) => ({ ...p, [batchId]: busyKey }));
    const res = await call();
    setBusyByBatch((p) => { const n = { ...p }; delete n[batchId]; return n; });
    pushToast(res.ok ? okToast(res) : errToast(res));
    await refreshBatches();
    return res.ok;
  }, [pushToast, refreshBatches]);

  const handleCreateBatch = useCallback(async (payload) => {
    const res = await createBatch(payload);
    if (res.ok && res.data?.batch) {
      pushToast({ status: res.status, tone: "success", title: `Batch created for ${res.data.batch.venueName}`, detail: `Pickup PIN ${res.data.batch.pickupCode} generated and SNS alert sent.` });
      await refreshBatches({ includeHostFields: true });
    } else pushToast({ status: res.status, tone: "error", title: "Batch creation rejected", detail: res.error || "Check input fields and coordinates." });
    return res;
  }, [pushToast, refreshBatches]);

  const handleClaim = useCallback(async (batchId, items) => {
    if (!session?.username) { pushToast({ status: 401, tone: "error", title: "Sign in required", detail: "Sign in as a Volunteer before claiming trays." }); return false; }
    return runBatchAction({
      batchId, busyKey: "claim", call: () => claimBatch({ batchId, items }),
      okToast: (r) => ({ status: r.status, tone: "success", title: `Reserved ${r.data?.claim?.traysCount ?? ""} trays as ${session.username}`, detail: "Head to the venue and enter the host's 4-digit PIN before your timer expires." }),
      errToast: (r) => ({ status: r.status, tone: r.status === 409 ? "error" : "warn", title: r.status === 409 ? "Claim conflict blocked" : "Claim failed", detail: r.error || "Unable to claim the selected trays." }),
    });
  }, [session, pushToast, runBatchAction]);

  const handleCancel = useCallback((batchId, claimId) => runBatchAction({
    batchId, busyKey: `cancel:${claimId}`, call: () => cancelClaim({ batchId, claimId }),
    okToast: (r) => ({ status: r.status, tone: "success", title: "Claim released early", detail: "Your reserved trays were refunded to the pool and an SNS re-alert was sent." }),
    errToast: (r) => ({ status: r.status, tone: r.status === 403 ? "warn" : "error", title: "Could not release claim", detail: r.error || "Unable to cancel claim." }),
  }), [runBatchAction]);

  const handleCheckin = useCallback((batchId, claimId, pickupCode) => runBatchAction({
    batchId, busyKey: `checkin:${claimId}`, call: () => checkinBatch({ batchId, claimId, pickupCode }),
    okToast: (r) => ({ status: r.status, tone: "success", title: "Checked in at venue", detail: "Pickup verified by PIN. Your no-show auto-release timer is now cancelled." }),
    errToast: (r) => ({ status: r.status, tone: r.status === 403 ? "warn" : "error", title: r.status === 403 ? "Check-in denied" : "Check-in failed", detail: r.error || "Verify the 4-digit venue pickup PIN." }),
  }), [runBatchAction]);

  const handleDeliver = useCallback((batchId, claimId) => runBatchAction({
    batchId, busyKey: `deliver:${claimId}`, call: () => deliverBatch({ batchId, claimId }),
    okToast: (r) => ({ status: r.status, tone: "success", title: "Claim marked delivered", detail: "Food rescue complete and logged in the batch audit trail." }),
    errToast: (r) => ({ status: r.status, tone: r.status === 403 ? "warn" : "error", title: "Delivery update rejected", detail: r.error || "Unable to mark claim delivered." }),
  }), [runBatchAction]);

  if (!isAppRoute) {
    return (
      <>
        <LandingPage showDemoEntry={ENABLE_DEMO_TOOLS} demoLoading={demoLoading} onOpenAuth={handleOpenAuth} onEnterDemo={handleEnterDemo} onEnterApp={handleEnterApp} />
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
        {authModal && (
          <AuthModal
            initialMode={authModal.mode}
            initialRole={authModal.role}
            dismissible
            showDemoEntry={ENABLE_DEMO_TOOLS}
            demoLoading={demoLoading}
            onAuthenticated={handleAuthenticated}
            onEnterDemo={handleEnterDemo}
            onClose={() => setAuthModal(null)}
          />
        )}
      </>
    );
  }

  if (!session) {
    return (
      <div className="app-shell">
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
        <AuthModal
          initialMode="signin"
          dismissible={false}
          showDemoEntry={ENABLE_DEMO_TOOLS}
          demoLoading={demoLoading}
          onAuthenticated={handleAuthenticated}
          onEnterDemo={handleEnterDemo}
          onNavigateHome={() => navigate("/")}
        />
      </div>
    );
  }

  return (
    <div className={`app-shell${showDemoUi ? " app-shell--demo-bar" : ""}`}>
      <TopBar
        lastSyncedAt={lastSyncedAt}
        isSyncing={isSyncing}
        syncError={syncError}
        localNowMs={localNowMs}
        onManualRefresh={() => refreshBatches({ includeHostFields })}
        onPushToast={pushToast}
        onNavigateHome={() => navigate("/")}
        authUser={session}
        onSignOut={handleSignOut}
        showDemoToggle={ENABLE_DEMO_TOOLS}
        demoActive={demoActive}
        demoLoading={demoLoading}
        onToggleDemo={handleToggleDemo}
      />
      {showDemoUi && DemoControlBar && (
        <Suspense fallback={null}>
          <DemoControlBar
            activeTab={effectiveTab}
            onSelectTab={handleDemoSelectTab}
            volunteerId={session.username}
            onChangeVolunteerId={handleDemoSwitchVolunteer}
            switching={demoLoading}
          />
        </Suspense>
      )}
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
      <main className={`app-main${showDemoUi ? "" : " app-main--no-drawer"}`}>
        {syncError && <div className="inline-banner inline-banner--error" role="alert"><span>Live sync paused: {syncError}</span><button type="button" className="btn btn-secondary btn-sm" onClick={() => refreshBatches({ includeHostFields })}>Retry Now</button></div>}
        {effectiveTab === "volunteer" && <VolunteerDispatch batches={batches} loading={loading} nowMs={nowMs} volunteerId={session.username} busyByBatch={busyByBatch} onClaim={handleClaim} onCancel={handleCancel} onCheckin={handleCheckin} onDeliver={handleDeliver} />}
        {effectiveTab === "host" && <HostPortal batches={batches} loading={loading} nowMs={nowMs} onCreateBatch={handleCreateBatch} onPushToast={pushToast} />}
        {effectiveTab === "arena" && showDemoUi && ConcurrencyArena && <Suspense fallback={<div className="lazy-fallback">Loading Concurrency Arena...</div>}><ConcurrencyArena batches={batches} onRefreshBatches={() => refreshBatches({ includeHostFields: false })} onPushToast={pushToast} /></Suspense>}
      </main>
      {showDemoUi && AwsProofDrawer && <Suspense fallback={null}><AwsProofDrawer lastSyncedAt={lastSyncedAt} /></Suspense>}
    </div>
  );
}
