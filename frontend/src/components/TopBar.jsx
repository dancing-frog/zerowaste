import { useEffect, useState } from "react";
import { subscribeAlerts } from "../api.js";
import { formatRelativeSync } from "../utils/core.js";

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function BrandMark() {
  return <div className="brand__text"><span className="brand__name">ZeroWaste</span><span className="brand__sub">Food Rescue</span></div>;
}

export default function TopBar({ lastSyncedAt, isSyncing, syncError, localNowMs, onManualRefresh, onPushToast, onNavigateHome, authUser = null, onSignOut, showDemoToggle = false, demoActive = false, demoLoading = false, onToggleDemo }) {
  const [alertsOpen, setAlertsOpen] = useState(false), [email, setEmail] = useState(""), [submitting, setSubmitting] = useState(false), [feedback, setFeedback] = useState(null);
  const rawAccountEmail = typeof authUser?.email === "string" ? authUser.email.trim().toLowerCase() : "";
  const isLocalDemoEmail = rawAccountEmail.endsWith(".local");
  const accountEmail = rawAccountEmail && !isLocalDemoEmail && SIMPLE_EMAIL_RE.test(rawAccountEmail) ? rawAccountEmail : null;

  useEffect(() => {
    if (!alertsOpen) return undefined;
    const onKey = (e) => { if (e.key === "Escape") setAlertsOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [alertsOpen]);

  const handleSubscribe = async (e) => {
    e.preventDefault();
    const targetEmail = accountEmail || email.trim().toLowerCase();
    if (!SIMPLE_EMAIL_RE.test(targetEmail)) return setFeedback({ ok: false, text: "Enter a valid email address to receive pickup alerts." });
    setSubmitting(true); setFeedback(null);
    const res = await (accountEmail ? subscribeAlerts() : subscribeAlerts(targetEmail));
    setSubmitting(false);
    if (res.ok) {
      const subscribedEmail = res.data?.email || targetEmail;
      setFeedback({ ok: true, text: res.data?.message || "Check your inbox and click the AWS SNS confirmation link to activate pickup alerts." });
      setEmail("");
      onPushToast({ status: res.status, tone: "success", title: `Alert subscription requested for ${subscribedEmail}`, detail: "Check your inbox and click the AWS SNS confirmation link." });
    } else {
      const msg = res.error || "Could not subscribe email for alerts.";
      setFeedback({ ok: false, text: msg });
      onPushToast({ status: res.status, tone: "error", title: "Email alert subscription failed", detail: msg });
    }
  };

  const indMod = syncError ? " sync-pill__indicator--error" : isSyncing ? " sync-pill__indicator--syncing" : "";

  return (
    <header className="topbar">
      <div className="topbar__inner">
        <div className="topbar__left">
          <button type="button" className="brand brand--btn" onClick={onNavigateHome} aria-label="Go to ZeroWaste home"><BrandMark /></button>
          <div className="sync-pill" title={syncError || "Polling live API every 5 seconds"}>
            <span className={`sync-pill__indicator${indMod}`} aria-hidden="true" />
            <span className="mono">{syncError ? "Sync issue" : formatRelativeSync(lastSyncedAt, localNowMs)}</span>
            <button type="button" className={`sync-pill__refresh ${isSyncing ? "sync-pill__refresh--spinning" : ""}`} onClick={onManualRefresh} disabled={isSyncing} aria-label="Refresh batches now" title="Refresh now">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66L20 8.5M20 4v4.5h-4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
          </div>
        </div>

        <div className="topbar__right">
          <div className="alerts-anchor">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setAlertsOpen((o) => !o); setFeedback(null); }} aria-expanded={alertsOpen} aria-haspopup="dialog">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 17h5l-1.4-1.4A2 2 0 0 1 18 14.2V11a6 6 0 1 0-12 0v3.2c0 .53-.21 1.04-.59 1.41L4 17h5m6 0a3 3 0 1 1-6 0" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
              Email Alerts
            </button>
            {alertsOpen && (
              <>
                <div className="alerts-backdrop" onClick={() => setAlertsOpen(false)} aria-hidden="true" />
                <div className="alerts-popover" role="dialog" aria-label="Subscribe to SNS pickup alerts">
                  <div className="alerts-popover__head">
                    <h2 className="alerts-popover__title">Instant Pickup Email Alerts</h2>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAlertsOpen(false)} aria-label="Close email alerts dialog">Close</button>
                  </div>
                  <p className="alerts-popover__desc">Subscribe via Amazon SNS to get immediate email alerts with Google Maps directions when venues post surplus food or claims auto-release.</p>
                  <form className="alerts-popover__form" onSubmit={handleSubscribe}>
                    {accountEmail ? (
                      <div className="alerts-popover__account">
                        <span className="alerts-popover__account-label">Sending alerts to</span>
                        <span className="alerts-popover__account-email mono">{accountEmail}</span>
                      </div>
                    ) : (
                      <>
                        {isLocalDemoEmail && <span className="field-hint">Demo accounts use .local addresses — enter a real email to test SNS alerts.</span>}
                        <input type="email" className="field-input" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" placeholder="volunteer@organization.org" required autoFocus />
                      </>
                    )}
                    <button type="submit" className="btn btn-emerald" disabled={submitting}>{submitting ? "Subscribing..." : "Subscribe to Email Alerts"}</button>
                  </form>
                  {feedback && <div className={`alerts-popover__feedback alerts-popover__feedback--${feedback.ok ? "ok" : "err"}`}>{feedback.text}</div>}
                </div>
              </>
            )}
          </div>

          {authUser && (
            <div className="topbar-account">
              <span className="topbar-account__name mono" title={`Signed in as ${authUser.username} (${authUser.role})`}>{authUser.username}</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={onSignOut}>Sign Out</button>
            </div>
          )}

          {showDemoToggle && (
            <button type="button" className={`btn btn-sm demo-toggle-btn${demoActive ? " demo-toggle-btn--active" : ""}`} onClick={onToggleDemo} disabled={demoLoading} aria-pressed={demoActive} title={demoActive ? "Exit demo mode" : "Enable demo mode with Cognito demo accounts"}>
              <span className="demo-toggle-btn__dot" aria-hidden="true" />{demoLoading ? "Demo..." : demoActive ? "Demo · ON" : "Demo"}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
