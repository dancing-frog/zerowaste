import "./ToastStack.css";

function getToneClass(status, explicitTone) {
  if (explicitTone === "success" || (status >= 200 && status < 300)) {
    return "success";
  }
  if (explicitTone === "warn" || status === 403) {
    return "warn";
  }
  return "error";
}

function formatStatusPill(status) {
  if (typeof status === "number" && status > 0) {
    return `HTTP ${status}`;
  }
  return "NETWORK";
}

export default function ToastStack({ toasts, onDismiss }) {
  if (!toasts || toasts.length === 0) {
    return null;
  }

  return (
    <div className="toast-stack" role="region" aria-label="Notifications" aria-live="polite">
      {toasts.map((toast) => {
        const tone = getToneClass(toast.status, toast.tone);
        return (
          <div key={toast.id} className={`toast toast--${tone}`}>
            <div className="toast__content">
              <div className="toast__head">
                <span className={`toast__code toast__code--${tone}`}>
                  {formatStatusPill(toast.status)}
                </span>
                <span className="toast__title">{toast.title}</span>
              </div>
              {toast.detail && <p className="toast__detail">{toast.detail}</p>}
            </div>
            <button
              type="button"
              className="toast__close"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss notification"
            >
              x
            </button>
          </div>
        );
      })}
    </div>
  );
}
