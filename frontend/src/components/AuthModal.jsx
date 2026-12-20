import { useEffect, useState } from "react";
import { AUTH_ROLES, confirmForgotPassword, confirmSignUp, forgotPassword, resendConfirmationCode, saveSession, signIn, signUp } from "../auth.js";

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLE_OPTIONS = [
  [AUTH_ROLES.VOLUNTEERS, "Volunteer / NGO", "Claim trays, verify PIN & deliver"],
  [AUTH_ROLES.HOSTS, "Host / Caterer", "Post surplus food & share gate PIN"],
];

export default function AuthModal({
  initialMode = "signin",
  initialRole = AUTH_ROLES.VOLUNTEERS,
  dismissible = true,
  showDemoEntry = false,
  demoLoading = false,
  onAuthenticated,
  onEnterDemo,
  onClose,
  onNavigateHome,
}) {
  const [mode, setMode] = useState(initialMode); // "signin" | "signup" | "confirm" | "forgot" | "reset"
  const [role, setRole] = useState(initialRole === AUTH_ROLES.HOSTS ? AUTH_ROLES.HOSTS : AUTH_ROLES.VOLUNTEERS);
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [info, setInfo] = useState(null);

  useEffect(() => {
    if (!dismissible) return undefined;
    const onKey = (e) => { if (e.key === "Escape" && !busy) onClose?.(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dismissible, busy, onClose]);

  const switchMode = (next) => { setMode(next); setError(null); setInfo(null); };

  const handleSignIn = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null); setInfo(null);
    const res = await signIn({ username, password });
    setBusy(false);
    if (res.ok && res.session) {
      saveSession(res.session);
      onAuthenticated?.(res.session);
      return;
    }
    if (res.code === "UserNotConfirmedException") {
      setMode("confirm");
      setInfo("Enter the 6-digit verification code sent to your email.");
      return;
    }
    setError(res.error || "Sign in failed.");
  };

  const handleSignUp = async (e) => {
    e.preventDefault();
    if (!SIMPLE_EMAIL_RE.test(email.trim())) { setError("Enter a valid email address."); return; }
    setBusy(true); setError(null); setInfo(null);
    const res = await signUp({ username, email, password, role });
    setBusy(false);
    if (res.ok) {
      setMode("confirm");
      setInfo(`Verification code sent to ${email.trim().toLowerCase()}.`);
      return;
    }
    setError(res.error || "Could not create account.");
  };

  const handleConfirm = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null); setInfo(null);
    const conf = await confirmSignUp({ username, code });
    if (!conf.ok) { setBusy(false); setError(conf.error || "Invalid verification code."); return; }

    if (password) {
      const login = await signIn({ username, password });
      setBusy(false);
      if (login.ok && login.session) { saveSession(login.session); onAuthenticated?.(login.session); return; }
      setMode("signin");
      setInfo("Email verified. Sign in with your password to continue.");
      return;
    }

    setBusy(false);
    setMode("signin");
    setInfo("Email verified. Sign in with your password to continue.");
  };

  const handleResend = async () => {
    setBusy(true); setError(null); setInfo(null);
    const res = await resendConfirmationCode({ username });
    setBusy(false);
    if (res.ok) setInfo("A new 6-digit verification code was sent to your email.");
    else setError(res.error || "Could not resend verification code.");
  };

  const handleRequestReset = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null); setInfo(null);
    const res = await forgotPassword({ username });
    setBusy(false);
    if (res.ok) {
      setCode("");
      setNewPassword("");
      setMode("reset");
      setInfo(`If ${username.trim()} has a verified email, a 6-digit reset code was sent.`);
      return;
    }
    setError(res.error || "Could not send password reset code.");
  };

  const handleConfirmReset = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null); setInfo(null);
    const res = await confirmForgotPassword({ username, code, newPassword });
    if (!res.ok) { setBusy(false); setError(res.error || "Could not reset password."); return; }

    const login = await signIn({ username, password: newPassword });
    setBusy(false);
    if (login.ok && login.session) {
      saveSession(login.session);
      onAuthenticated?.(login.session);
      return;
    }
    setPassword("");
    setNewPassword("");
    setCode("");
    setMode("signin");
    setInfo("Password updated. Sign in with your new password.");
  };

  const titleByMode = {
    signin: "Sign in to ZeroWaste",
    signup: "Create ZeroWaste account",
    confirm: "Verify your email",
    forgot: "Reset your password",
    reset: "Set a new password",
  };
  const subByMode = {
    signin: "Secured with Amazon Cognito JWT authentication.",
    signup: "Secured with Amazon Cognito JWT authentication.",
    confirm: `Confirm account ${username.trim()} with the 6-digit email code.`,
    forgot: "Enter your username to receive a 6-digit reset code on your verified email.",
    reset: `Enter the 6-digit reset code sent for ${username.trim()} and choose a new password.`,
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => { if (dismissible && e.target === e.currentTarget && !busy) onClose?.(); }}
    >
      <div className="modal-dialog modal-dialog--auth" role="dialog" aria-modal="true" aria-labelledby="auth-modal-title">
        <div className="modal-dialog__head">
          <div>
            <h2 id="auth-modal-title" className="modal-dialog__title">{titleByMode[mode]}</h2>
            <p className="modal-dialog__sub">{subByMode[mode]}</p>
          </div>
          {dismissible && (
            <button type="button" className="modal-dialog__close" onClick={onClose} disabled={busy} aria-label="Close sign in dialog">&times;</button>
          )}
        </div>

        {(mode === "signin" || mode === "signup") && (
          <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
            <button type="button" role="tab" aria-selected={mode === "signin"} className={`feed-tab${mode === "signin" ? " feed-tab--active" : ""}`} onClick={() => switchMode("signin")}>
              Sign In
            </button>
            <button type="button" role="tab" aria-selected={mode === "signup"} className={`feed-tab${mode === "signup" ? " feed-tab--active" : ""}`} onClick={() => switchMode("signup")}>
              Create Account
            </button>
          </div>
        )}

        {error && <div className="auth-alert auth-alert--error" role="alert">{error}</div>}
        {info && <div className="auth-alert auth-alert--info" role="status">{info}</div>}

        {mode === "signin" && (
          <form className="host-form" onSubmit={handleSignIn}>
            <div className="field-group">
              <label className="field-label" htmlFor="auth-signin-user">Username</label>
              <input id="auth-signin-user" type="text" className="field-input" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" placeholder="your-username" required autoFocus />
            </div>
            <div className="field-group">
              <div className="auth-label-row">
                <label className="field-label" htmlFor="auth-signin-pass">Password</label>
                <button type="button" className="text-link-btn" onClick={() => switchMode("forgot")} disabled={busy}>Forgot password?</button>
              </div>
              <input id="auth-signin-pass" type="password" className="field-input" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy || demoLoading}>
              {busy ? "Signing in..." : "Sign In"}
            </button>
          </form>
        )}

        {mode === "signup" && (
          <form className="host-form" onSubmit={handleSignUp} autoComplete="off">
            <div className="field-group">
              <span className="field-label">Account Role</span>
              <div className="auth-role-grid" role="radiogroup" aria-label="Choose account role">
                {ROLE_OPTIONS.map(([val, label, desc]) => (
                  <button
                    key={val}
                    type="button"
                    role="radio"
                    aria-checked={role === val}
                    className={`auth-role-option${role === val ? " auth-role-option--active" : ""}`}
                    onClick={() => setRole(val)}
                  >
                    <span className="auth-role-option__title">{label}</span>
                    <span className="auth-role-option__desc">{desc}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="auth-signup-user">Username</label>
              <input id="auth-signup-user" type="text" className="field-input" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" spellCheck={false} placeholder="e.g., priya-rescue" required />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="auth-signup-contact">Email</label>
              <input id="auth-signup-contact" name="zw-contact" type="text" inputMode="email" className="field-input" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" spellCheck={false} placeholder="you@organization.org" required />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="auth-signup-pass">Password</label>
              <input id="auth-signup-pass" type="password" className="field-input" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={8} required />
              <span className="field-hint">At least 8 characters with uppercase, lowercase, and a number.</span>
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy || demoLoading}>
              {busy ? "Creating account..." : "Create Account"}
            </button>
          </form>
        )}

        {mode === "confirm" && (
          <form className="host-form" onSubmit={handleConfirm}>
            <div className="field-group">
              <label className="field-label" htmlFor="auth-confirm-code">6-Digit Verification Code</label>
              <input
                id="auth-confirm-code"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                className="field-input mono"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="123456"
                required
                autoFocus
              />
            </div>
            <button type="submit" className="btn btn-emerald" disabled={busy || code.length < 6}>
              {busy ? "Verifying..." : "Verify & Continue"}
            </button>
            <div className="auth-confirm-links">
              <button type="button" className="text-link-btn" onClick={handleResend} disabled={busy}>Resend code</button>
              <button type="button" className="text-link-btn text-link-btn--muted" onClick={() => switchMode("signin")} disabled={busy}>Back to Sign In</button>
            </div>
          </form>
        )}

        {mode === "forgot" && (
          <form className="host-form" onSubmit={handleRequestReset}>
            <div className="field-group">
              <label className="field-label" htmlFor="auth-forgot-user">Username</label>
              <input id="auth-forgot-user" type="text" className="field-input" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" placeholder="e.g., expvol" required autoFocus />
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy || !username.trim()}>
              {busy ? "Sending code..." : "Send Reset Code"}
            </button>
            <div className="auth-confirm-links">
              <button type="button" className="text-link-btn text-link-btn--muted" onClick={() => switchMode("signin")} disabled={busy}>Back to Sign In</button>
            </div>
          </form>
        )}

        {mode === "reset" && (
          <form className="host-form" onSubmit={handleConfirmReset}>
            <div className="field-group">
              <label className="field-label" htmlFor="auth-reset-code">6-Digit Reset Code</label>
              <input
                id="auth-reset-code"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                className="field-input mono"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="123456"
                required
                autoFocus
              />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="auth-reset-pass">New Password</label>
              <input id="auth-reset-pass" type="password" className="field-input" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" minLength={8} required />
              <span className="field-hint">At least 8 characters with uppercase, lowercase, and a number.</span>
            </div>
            <button type="submit" className="btn btn-emerald" disabled={busy || code.length < 6 || newPassword.length < 8}>
              {busy ? "Updating password..." : "Reset Password & Sign In"}
            </button>
            <div className="auth-confirm-links">
              <button type="button" className="text-link-btn text-link-btn--muted" onClick={() => switchMode("forgot")} disabled={busy}>Resend reset code</button>
              <button type="button" className="text-link-btn text-link-btn--muted" onClick={() => switchMode("signin")} disabled={busy}>Back to Sign In</button>
            </div>
          </form>
        )}

        {(showDemoEntry || onNavigateHome) && (
          <div className="auth-modal__footer">
            {showDemoEntry && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => onEnterDemo?.(role === AUTH_ROLES.HOSTS ? "host" : "volunteer")} disabled={busy || demoLoading}>
                {demoLoading ? "Signing into demo..." : "Try Demo Mode"}
              </button>
            )}
            {onNavigateHome && (
              <button type="button" className="text-link-btn text-link-btn--muted" onClick={onNavigateHome} disabled={busy || demoLoading}>
                Back to Home
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
