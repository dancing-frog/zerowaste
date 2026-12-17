export function computeClockOffset(serverTime) {
  if (typeof serverTime !== "number" || !Number.isFinite(serverTime)) {
    return 0;
  }
  return serverTime - Date.now();
}

export function formatCountdown(remainingMs) {
  if (typeof remainingMs !== "number" || !Number.isFinite(remainingMs)) {
    return "--:--";
  }
  if (remainingMs <= 0) {
    return "Expired";
  }

  const totalSeconds = Math.ceil(remainingMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  }
  if (minutes >= 10) {
    return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function computeRemainingRatio(startMs, endMs, nowMs) {
  if (
    typeof startMs !== "number" ||
    typeof endMs !== "number" ||
    endMs <= startMs
  ) {
    return 0;
  }
  const total = endMs - startMs;
  const remaining = Math.max(0, endMs - nowMs);
  return Math.max(0, Math.min(1, remaining / total));
}

export function formatTimestamp(epochMs) {
  if (typeof epochMs !== "number" || !Number.isFinite(epochMs)) {
    return "--";
  }
  return new Date(epochMs).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function formatRelativeSync(lastSyncedMs, localNowMs) {
  if (!lastSyncedMs) {
    return "Syncing...";
  }
  const diffSec = Math.max(0, Math.floor((localNowMs - lastSyncedMs) / 1000));
  if (diffSec < 2) {
    return "Synced just now";
  }
  if (diffSec < 60) {
    return `Synced ${diffSec}s ago`;
  }
  const mins = Math.floor(diffSec / 60);
  return `Synced ${mins}m ago`;
}
