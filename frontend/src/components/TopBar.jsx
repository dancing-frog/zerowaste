import { useEffect, useState } from "react";
import { subscribeAlerts } from "../api.js";
import { formatRelativeSync } from "../utils/time.js";
import "./TopBar.css";

const VOLUNTEER_PRESETS = ["vol-priya", "vol-rohan", "vol-aarav"];
const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function TopBar({
  tabs,
  activeTab,
  onSelectTab,
  volunteerId,
  onChangeVolunteerId,
  lastSyncedAt,
  isSyncing,
  syncError,
  localNowMs,
  onManualRefresh,
  onPushToast,
}) {
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [submittingAlert, setSubmittingAlert] = useState(false);
  const [alertFeedback, setAlertFeedback] = useState(null);

  useEffect(() => {
    if (!alertsOpen) {
      return undefined;
    }
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        setAlertsOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [alertsOpen]);

  const handleSubscribe = async (event) => {
    event.preventDefault();
    const trimmed = email.trim().toLowerCase();
    if (!SIMPLE_EMAIL_RE.test(trimmed)) {
      setAlertFeedback({
        ok: false,
        text: "Enter a valid email address to receive pickup alerts.",
      });
      return;
    }

    setSubmittingAlert(true);
    setAlertFeedback(null);
    const res = await subscribeAlerts(trimmed);
    setSubmittingAlert(false);

    if (res.ok) {
      const msg =
        res.data?.message ||
        "Check your inbox and click the AWS SNS confirmation link to activate pickup alerts.";
      setAlertFeedback({ ok: true, text: msg });
      setEmail("");
      onPushToast({
        status: res.status,
        tone: "success",
        title: `Alert subscription requested for ${trimmed}`,
        detail: "Check your inbox and click the AWS SNS confirmation link.",
      });
    } else {
      const errMsg = res.error || "Could not subscribe email for alerts.";
      setAlertFeedback({ ok: false, text: errMsg });
      onPushToast({
        status: res.status,
        tone: "error",
        title: "Email alert subscription failed",
        detail: errMsg,
      });
    }
  };

  const indicatorClass = syncError
    ? "sync-pill__indicator sync-pill__indicator--error"
    : isSyncing
      ? "sync-pill__indicator sync-pill__indicator--syncing"
      : "sync-pill__indicator";

  return (
    <header className="topbar">
      <div className="topbar__inner">
        <div className="topbar__left">
          <div className="brand">
            <svg
              className="brand__mark"
              viewBox="0 0 36 36"
              fill="none"
              aria-hidden="true"
            >
              <rect width="36" height="36" rx="10" fill="var(--emerald)" />
              <path
                d="M11 23.5C11 16.5 16.2 11 24.5 10.5C24 18.8 18.5 24 11.5 24L11 23.5Z"
                fill="var(--bg-page)"
              />
              <path
                d="M10.5 25.5L19.5 16.5"
                stroke="var(--terracotta)"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
            </svg>
            <div className="brand__text">
              <span className="brand__name">ZeroWaste</span>
              <span className="brand__sub">Winter Food Rescue</span>
            </div>
          </div>

          <div className="sync-pill" title={syncError || "Polling live API every 5 seconds"}>
            <span className={indicatorClass} aria-hidden="true" />
            <span className="mono">
              {syncError ? "Sync issue" : formatRelativeSync(lastSyncedAt, localNowMs)}
            </span>
            <button
              type="button"
              className={`sync-pill__refresh ${isSyncing ? "sync-pill__refresh--spinning" : ""}`}
              onClick={onManualRefresh}
              disabled={isSyncing}
              aria-label="Refresh batches now"
              title="Refresh now"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M20 12a8 8 0 1 1-2.34-5.66L20 8.5M20 4v4.5h-4.5"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </div>
        </div>

        <nav className="topbar__tabs" aria-label="Workspace views">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`topbar__tab ${activeTab === tab.id ? "topbar__tab--active" : ""}`}
              onClick={() => onSelectTab(tab.id)}
              aria-current={activeTab === tab.id ? "page" : undefined}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        <div className="topbar__right">
          <div className="volunteer-picker">
            <span className="volunteer-picker__label">Volunteer</span>
            <div className="volunteer-picker__presets" role="group" aria-label="Volunteer presets">
              {VOLUNTEER_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`volunteer-pill ${volunteerId === preset ? "volunteer-pill--active" : ""}`}
                  onClick={() => onChangeVolunteerId(preset)}
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              type="text"
              className="volunteer-picker__input"
              value={volunteerId}
              onChange={(event) => onChangeVolunteerId(event.target.value)}
              placeholder="vol-name"
              aria-label="Active volunteer ID"
              maxLength={40}
            />
          </div>

          <div className="alerts-anchor">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setAlertsOpen((prev) => !prev);
                setAlertFeedback(null);
              }}
              aria-expanded={alertsOpen}
              aria-haspopup="dialog"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M15 17h5l-1.4-1.4A2 2 0 0 1 18 14.2V11a6 6 0 1 0-12 0v3.2c0 .53-.21 1.04-.59 1.41L4 17h5m6 0a3 3 0 1 1-6 0"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              Email Alerts
            </button>

            {alertsOpen && (
              <>
                <div
                  className="alerts-backdrop"
                  onClick={() => setAlertsOpen(false)}
                  aria-hidden="true"
                />
                <div
                  className="alerts-popover"
                  role="dialog"
                  aria-label="Subscribe to SNS pickup alerts"
                >
                  <div className="alerts-popover__head">
                    <h2 className="alerts-popover__title">Instant Pickup Email Alerts</h2>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setAlertsOpen(false)}
                      aria-label="Close email alerts dialog"
                    >
                      Close
                    </button>
                  </div>
                  <p className="alerts-popover__desc">
                    Subscribe via Amazon SNS to get immediate email alerts with Google Maps
                    directions when venues post surplus food or claims auto-release.
                  </p>
                  <form className="alerts-popover__form" onSubmit={handleSubscribe}>
                    <input
                      type="email"
                      className="field-input"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="volunteer@organization.org"
                      required
                      autoFocus
                    />
                    <button
                      type="submit"
                      className="btn btn-emerald"
                      disabled={submittingAlert}
                    >
                      {submittingAlert ? "Subscribing..." : "Subscribe to Email Alerts"}
                    </button>
                  </form>
                  {alertFeedback && (
                    <div
                      className={`alerts-popover__feedback ${
                        alertFeedback.ok
                          ? "alerts-popover__feedback--ok"
                          : "alerts-popover__feedback--err"
                      }`}
                      style={{ marginTop: "10px" }}
                    >
                      {alertFeedback.text}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
