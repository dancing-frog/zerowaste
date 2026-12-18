export const MS_PER_SECOND = 1000;
export const SECONDS_PER_MINUTE = 60;
export const SECONDS_PER_HOUR = 3600;
export const MS_PER_MINUTE = SECONDS_PER_MINUTE * MS_PER_SECOND;

export const BATCH_STATUS = Object.freeze({
  OPEN: "OPEN",
  PARTIALLY_CLAIMED: "PARTIALLY_CLAIMED",
  CLAIMED: "CLAIMED",
  CHECKED_IN: "CHECKED_IN",
  PARTIALLY_DELIVERED: "PARTIALLY_DELIVERED",
  DELIVERED: "DELIVERED",
  EXPIRED: "EXPIRED",
});

export const CLAIM_STATUS = Object.freeze({
  CLAIMED: "CLAIMED",
  CHECKED_IN: "CHECKED_IN",
  DELIVERED: "DELIVERED",
  CANCELLED: "CANCELLED",
  AUTO_RELEASED: "AUTO_RELEASED",
  EXPIRED: "EXPIRED",
});

export const STATUS_LABELS = Object.freeze({
  OPEN: "Open",
  PARTIALLY_CLAIMED: "Partially Claimed",
  CLAIMED: "Claimed",
  CHECKED_IN: "Checked In",
  PARTIALLY_DELIVERED: "Partially Delivered",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
  AUTO_RELEASED: "Auto-Released",
  EXPIRED: "Expired",
});

export const ACTIVE_BATCH_STATUSES = new Set([
  BATCH_STATUS.OPEN,
  BATCH_STATUS.PARTIALLY_CLAIMED,
  BATCH_STATUS.CLAIMED,
  BATCH_STATUS.CHECKED_IN,
]);
export const DELIVERED_BATCH_STATUSES = new Set([BATCH_STATUS.DELIVERED, BATCH_STATUS.PARTIALLY_DELIVERED]);

export const MAX_DISHES = 15;
export const MAX_DISH_NAME_LEN = 80;
export const MAX_TRAYS = 500;
export const DEFAULT_SAFETY_MINUTES = 90;
export const PIN_LEN = 4;
export const AVG_MEALS_PER_TRAY = 15;

export const EVENT_SURPLUS_RATES = Object.freeze({
  wedding: 0.15,
  corporate: 0.12,
  private: 0.1,
});
const KG_FOOD_PER_MEAL = 0.35;
const CO2_KG_PER_KG_FOOD = 2.5;

const EARTH_RADIUS_KM = 6371;
const toRad = (deg) => (deg * Math.PI) / 180;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

export const hasValidCoords = (p) =>
  Boolean(p && typeof p === "object" && isNum(p.lat) && isNum(p.lng) && p.lat >= -90 && p.lat <= 90 && p.lng >= -180 && p.lng <= 180 && !(p.lat === 0 && p.lng === 0));

export const roundCoord = (v) => (isNum(v) ? Number(v.toFixed(6)) || 0 : null);

export function haversineKm(a, b) {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function formatDistance(km) {
  if (!isNum(km) || km < 0) return "";
  if (km < 1) return `${Math.max(10, Math.round(km * 100) * 10)} m away`;
  return km < 10 ? `${km.toFixed(1)} km away` : `${Math.round(km)} km away`;
}

export const buildMapsDirectionsUrl = (lat, lng) =>
  hasValidCoords({ lat, lng }) ? `https://www.google.com/maps/dir/?api=1&destination=${lat}%2C${lng}` : null;

export function requestCurrentLocation({
  unavailableMessage = "Geolocation is not supported by this browser.",
  nullIslandMessage = "Could not determine valid GPS coordinates.",
  deniedFallbackMessage = "Location access denied.",
} = {}) {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return resolve({ ok: false, error: unavailableMessage });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: roundCoord(pos.coords.latitude), lng: roundCoord(pos.coords.longitude) };
        resolve(hasValidCoords(coords) ? { ok: true, coords } : { ok: false, error: nullIslandMessage });
      },
      (err) => resolve({ ok: false, error: err?.message || deniedFallbackMessage }),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  });
}

export const computeClockOffset = (serverTime) => (isNum(serverTime) ? serverTime - Date.now() : 0);

export function formatCountdown(ms) {
  if (!isNum(ms)) return "--:--";
  if (ms <= 0) return "Expired";
  const total = Math.ceil(ms / MS_PER_SECOND);
  const h = Math.floor(total / SECONDS_PER_HOUR);
  const m = Math.floor((total % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  const s = total % SECONDS_PER_MINUTE;
  const pad = (n) => String(n).padStart(2, "0");
  if (h > 0) return `${h}h ${pad(m)}m`;
  return m >= 10 ? `${m}m ${pad(s)}s` : `${pad(m)}:${pad(s)}`;
}

export function computeRemainingRatio(startMs, endMs, nowMs) {
  if (!isNum(startMs) || !isNum(endMs) || endMs <= startMs) return 0;
  return Math.max(0, Math.min(1, (endMs - nowMs) / (endMs - startMs)));
}

export const formatTimestamp = (ms) =>
  isNum(ms) ? new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "--";

export function formatRelativeSync(lastSyncedMs, localNowMs) {
  if (!lastSyncedMs) return "Syncing...";
  const sec = Math.max(0, Math.floor((localNowMs - lastSyncedMs) / MS_PER_SECOND));
  if (sec < 2) return "Synced just now";
  return sec < SECONDS_PER_MINUTE ? `Synced ${sec}s ago` : `Synced ${Math.floor(sec / SECONDS_PER_MINUTE)}m ago`;
}

export const resolveAppRoute = (pathname) =>
  typeof pathname === "string" && (pathname === "/app" || pathname.startsWith("/app/"))
    ? "/app"
    : "/";

export const formatStatusLabel = (s) => STATUS_LABELS[s] || s;
export const pluralizeTrays = (n) => (n === 1 ? "tray" : "trays");

export function formatClaimDishes(claim) {
  if (Array.isArray(claim?.itemBreakdown) && claim.itemBreakdown.length) {
    return claim.itemBreakdown.map((it) => `${it.qty}x ${it.name}`).join(", ");
  }
  const n = claim?.traysCount || 0;
  return `${n} ${pluralizeTrays(n)}`;
}

export function shortArnId(arn) {
  if (!arn || typeof arn !== "string") return null;
  const last = arn.split(":").pop() || arn;
  return last.length > 14 ? `...${last.slice(-14)}` : last;
}

export const isPickableBatch = (b) => {
  const s = b?.status || BATCH_STATUS.OPEN;
  return !b?.isLegacy && !b?.expired && Number(b?.traysAvailable ?? 0) > 0 && s !== BATCH_STATUS.EXPIRED && s !== BATCH_STATUS.DELIVERED;
};

export const isExpiringCandidate = (b) =>
  !b?.expired && (b?.status === BATCH_STATUS.OPEN || b?.status === BATCH_STATUS.PARTIALLY_CLAIMED || b?.status === BATCH_STATUS.CLAIMED);

export function getSafetyUrgency(ms, demoMode) {
  if (ms == null) return "normal";
  if (ms <= (demoMode ? 30 * MS_PER_SECOND : 10 * MS_PER_MINUTE)) return "critical";
  if (ms <= (demoMode ? 60 * MS_PER_SECOND : 25 * MS_PER_MINUTE)) return "urgent";
  return "normal";
}

export const isClaimTimerCritical = (ms, demoMode) =>
  ms != null && ms <= (demoMode ? 10 * MS_PER_SECOND : 3 * MS_PER_MINUTE);

export function computeLandingImpact(batches) {
  let traysRescued = 0;
  let traysExpired = 0;
  let traysOpen = 0;
  let openBatch = null;

  for (const b of batches) {
    const delivered = Number(b.traysDelivered || 0);
    const checkedIn = Number(b.traysCheckedIn || 0);
    const total = Number(b.traysTotal || 0);
    const avail = Number(b.traysAvailable || 0);

    traysRescued += delivered;
    if (b.expired || b.status === BATCH_STATUS.EXPIRED || b.status === BATCH_STATUS.PARTIALLY_DELIVERED) {
      traysExpired += Math.max(0, total - delivered - checkedIn);
    } else if (avail > 0) {
      traysOpen += avail;
      if (!openBatch && isPickableBatch(b)) openBatch = b;
    }
  }

  return {
    totalBatches: batches.length,
    traysRescued,
    traysExpired,
    traysOpen,
    estimatedMealsGiven: traysRescued * AVG_MEALS_PER_TRAY,
    estimatedMealsLost: traysExpired * AVG_MEALS_PER_TRAY,
    openBatch,
    recentBatches: batches.slice(0, 3),
  };
}

export function estimateEventWaste({ eventType = "wedding", guests = 300 } = {}) {
  const safeGuests = Math.max(20, Math.min(2000, Math.round(Number(guests) || 0)));
  const surplusRate = EVENT_SURPLUS_RATES[eventType] ?? EVENT_SURPLUS_RATES.wedding;
  const surplusMeals = Math.max(1, Math.round(safeGuests * surplusRate));
  const surplusTrays = Math.max(1, Math.ceil(surplusMeals / AVG_MEALS_PER_TRAY));
  const co2Kg = Math.round(surplusMeals * KG_FOOD_PER_MEAL * CO2_KG_PER_KG_FOOD);
  return { surplusRate, surplusMeals, surplusTrays, co2Kg };
}

export function computeDispatchStats(batches) {
  let openNow = 0;
  let traysAvailable = 0;
  let inTransitTrays = 0;
  let traysRescued = 0;
  for (const b of batches) {
    if ((b.status === BATCH_STATUS.OPEN || b.status === BATCH_STATUS.PARTIALLY_CLAIMED) && !b.expired) {
      openNow += 1;
      traysAvailable += Number(b.traysAvailable || 0);
    }
    inTransitTrays += Number(b.traysClaimed || 0) + Number(b.traysCheckedIn || 0);
    traysRescued += Number(b.traysDelivered || 0);
  }
  return { openNow, traysAvailable, inTransitTrays, traysRescued };
}

export function filterAndSortBatches({ batches, filterMode, sortMode, distanceMap }) {
  const filtered = batches.filter((b) =>
    filterMode === "active"
      ? ACTIVE_BATCH_STATUSES.has(b.status)
      : filterMode === "delivered"
        ? DELIVERED_BATCH_STATUSES.has(b.status)
        : true
  );
  return [...filtered].sort((a, b) => {
    if (sortMode === "nearest") {
      const da = distanceMap.has(a.batchId) ? distanceMap.get(a.batchId) : Infinity;
      const db = distanceMap.has(b.batchId) ? distanceMap.get(b.batchId) : Infinity;
      return da !== db ? da - db : (b.createdAt ?? 0) - (a.createdAt ?? 0);
    }
    if (sortMode === "expiring") {
      const aAct = isExpiringCandidate(a);
      const bAct = isExpiringCandidate(b);
      if (aAct !== bAct) return aAct ? -1 : 1;
      return (a.expiresAt ?? Number.MAX_SAFE_INTEGER) - (b.expiresAt ?? Number.MAX_SAFE_INTEGER);
    }
    return (b.createdAt ?? 0) - (a.createdAt ?? 0);
  });
}

export function validateHostItemRows(rows) {
  if (!Array.isArray(rows) || !rows.length) {
    return { valid: false, totalTrays: 0, parsedItems: [], error: "Add at least one dish." };
  }
  const parsedItems = [];
  const seen = new Set();
  let totalTrays = 0;
  let error = null;

  for (const row of rows) {
    const name = (row.name || "").trim();
    const qty = Number.parseInt(row.traysTotal, 10);
    if (!name) { error = "Every dish row needs a name."; continue; }
    if (name.length > MAX_DISH_NAME_LEN) { error = `Dish names must be ${MAX_DISH_NAME_LEN} characters or fewer.`; continue; }
    const lower = name.toLowerCase();
    if (seen.has(lower)) { error = `Duplicate dish name "${name}". Combine trays into one row.`; continue; }
    seen.add(lower);
    if (!Number.isInteger(qty) || qty < 1) { error = `Trays for "${name}" must be a whole number >= 1.`; continue; }
    totalTrays += qty;
    parsedItems.push({ name, traysTotal: qty });
  }
  if (!error && totalTrays > MAX_TRAYS) error = `Total trays across all dishes cannot exceed ${MAX_TRAYS}.`;
  return { valid: !error && parsedItems.length === rows.length, totalTrays, parsedItems, error };
}
