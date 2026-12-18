function resolveTone(status, tone) {
  if (tone === "success" || (status >= 200 && status < 300)) return "success";
  return tone === "warn" || status === 403 ? "warn" : "error";
}

export default function ToastStack({ toasts, onDismiss }) {
  if (!toasts?.length) return null;
  return (
    <div className="toast-stack" role="region" aria-label="Notifications" aria-live="polite">
      {toasts.map((t) => {
        const tone = resolveTone(t.status, t.tone);
        return (
          <div key={t.id} className={`toast toast--${tone}`}>
            <div className="toast__content">
              <div className="toast__head">
                <span className={`toast__code toast__code--${tone}`}>
                  {typeof t.status === "number" && t.status > 0 ? `HTTP ${t.status}` : "NETWORK"}
                </span>
                <span className="toast__title">{t.title}</span>
              </div>
              {t.detail && <p className="toast__detail">{t.detail}</p>}
            </div>
            <button type="button" className="toast__close" onClick={() => onDismiss(t.id)} aria-label="Dismiss notification">
              x
            </button>
          </div>
        );
      })}
    </div>
  );
}
