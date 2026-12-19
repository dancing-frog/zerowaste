export const MS_PER_SECOND = 1000, SECONDS_PER_MINUTE = 60, SECONDS_PER_HOUR = 3600, MS_PER_MINUTE = 60000;
export const BATCH_STATUS = Object.freeze({
  OPEN: "OPEN", PARTIALLY_CLAIMED: "PARTIALLY_CLAIMED", CLAIMED: "CLAIMED",
  CHECKED_IN: "CHECKED_IN", PARTIALLY_DELIVERED: "PARTIALLY_DELIVERED", DELIVERED: "DELIVERED", EXPIRED: "EXPIRED",
});
export const CLAIM_STATUS = Object.freeze({
  CLAIMED: "CLAIMED", CHECKED_IN: "CHECKED_IN", DELIVERED: "DELIVERED",
  CANCELLED: "CANCELLED", AUTO_RELEASED: "AUTO_RELEASED", EXPIRED: "EXPIRED",
});
export const STATUS_LABELS = Object.freeze({
  OPEN: "Open", PARTIALLY_CLAIMED: "Partially Claimed", CLAIMED: "Claimed", CHECKED_IN: "Checked In",
  PARTIALLY_DELIVERED: "Partially Delivered", DELIVERED: "Delivered", CANCELLED: "Cancelled", AUTO_RELEASED: "Auto-Released", EXPIRED: "Expired",
});
export const ACTIVE_CLAIM_STATUSES = new Set([CLAIM_STATUS.CLAIMED, CLAIM_STATUS.CHECKED_IN]);
export const MAX_DISHES = 15, MAX_DISH_NAME_LEN = 80, MAX_TRAYS = 500, DEFAULT_SAFETY_MINUTES = 90, PIN_LEN = 4, AVG_MEALS_PER_TRAY = 15;
export const EVENT_SURPLUS_RATES = Object.freeze({ wedding: 0.15, corporate: 0.12, private: 0.1 });

const DEMO_CRITICAL_SAFETY_MS = 30 * MS_PER_SECOND, DEMO_URGENT_SAFETY_MS = 60 * MS_PER_SECOND;
const STD_CRITICAL_SAFETY_MS = 5 * MS_PER_MINUTE, STD_URGENT_SAFETY_MS = 15 * MS_PER_MINUTE;
const KG_FOOD_PER_MEAL = 0.35, CO2_KG_PER_KG_FOOD = 2.5, EARTH_RADIUS_KM = 6371;
const toRad = (deg) => (deg * Math.PI) / 180;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const clamp01 = (v) => Math.max(0, Math.min(1, v));
export const smoothstep = (t) => { const c = clamp01(t); return c * c * (3 - 2 * c); };
export const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2);
export const prefersReducedMotion = () => typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);

export const hasValidCoords = (p) =>
  Boolean(p && typeof p === "object" && isNum(p.lat) && isNum(p.lng) && p.lat >= -90 && p.lat <= 90 && p.lng >= -180 && p.lng <= 180 && !(p.lat === 0 && p.lng === 0));
export const roundCoord = (v) => (isNum(v) ? Number(v.toFixed(6)) || 0 : null);

export function haversineKm(a, b) {
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function formatCompactDistance(km) {
  if (!isNum(km) || km < 0) return "";
  if (km < 1) return `${Math.max(10, Math.round(km * 100) * 10)} m`;
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

export function formatDistance(km) {
  const compact = formatCompactDistance(km);
  return compact ? `${compact} away` : "";
}

export const buildMapsDirectionsUrl = (lat, lng) => hasValidCoords({ lat, lng }) ? `https://www.google.com/maps/dir/?api=1&destination=${lat}%2C${lng}` : null;

export function requestCurrentLocation({ unavailableMessage = "Geolocation is not supported by this browser.", nullIslandMessage = "Could not determine valid GPS coordinates.", deniedFallbackMessage = "Location access denied." } = {}) {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return resolve({ ok: false, error: unavailableMessage });
    navigator.geolocation.getCurrentPosition(
      (pos) => { const coords = { lat: roundCoord(pos.coords.latitude), lng: roundCoord(pos.coords.longitude) }; resolve(hasValidCoords(coords) ? { ok: true, coords } : { ok: false, error: nullIslandMessage }); },
      (err) => resolve({ ok: false, error: err?.message || deniedFallbackMessage }),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  });
}

export const computeClockOffset = (serverTime) => (isNum(serverTime) ? serverTime - Date.now() : 0);

export function formatCountdown(ms) {
  if (!isNum(ms)) return "--:--";
  if (ms <= 0) return "Expired";
  const total = Math.ceil(ms / MS_PER_SECOND), h = Math.floor(total / SECONDS_PER_HOUR), m = Math.floor((total % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE), s = total % SECONDS_PER_MINUTE;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}h ${pad(m)}m` : m >= 10 ? `${m}m ${pad(s)}s` : `${pad(m)}:${pad(s)}`;
}

export const computeRemainingRatio = (startMs, endMs, nowMs) => (!isNum(startMs) || !isNum(endMs) || endMs <= startMs ? 0 : clamp01((endMs - nowMs) / (endMs - startMs)));
export const formatTimestamp = (ms) => (isNum(ms) ? new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "--");
export const formatShortTime = (ms) => (isNum(ms) ? new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "");

export function formatRelativeSync(lastSyncedMs, localNowMs) {
  if (!lastSyncedMs) return "Syncing...";
  const sec = Math.max(0, Math.floor((localNowMs - lastSyncedMs) / MS_PER_SECOND));
  return sec < 2 ? "Synced just now" : sec < SECONDS_PER_MINUTE ? `Synced ${sec}s ago` : `Synced ${Math.floor(sec / SECONDS_PER_MINUTE)}m ago`;
}

export const resolveAppRoute = (p) => (typeof p === "string" && (p === "/app" || p.startsWith("/app/")) ? "/app" : "/");
export const formatStatusLabel = (s) => STATUS_LABELS[s] || s;
export const pluralizeTrays = (n) => (n === 1 ? "tray" : "trays");

export function formatClaimBreakdown(claim) {
  if (!Array.isArray(claim?.itemBreakdown) || !claim.itemBreakdown.length) return "";
  return claim.itemBreakdown.map((it) => `${it.qty}\u00d7 ${it.name}`).join(", ");
}

export function formatClaimDishes(claim) {
  if (Array.isArray(claim?.itemBreakdown) && claim.itemBreakdown.length) return claim.itemBreakdown.map((it) => `${it.qty}x ${it.name}`).join(", ");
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
export const isExpiringCandidate = (b) => !b?.expired && (b?.status === BATCH_STATUS.OPEN || b?.status === BATCH_STATUS.PARTIALLY_CLAIMED || b?.status === BATCH_STATUS.CLAIMED);

export function getSafetyUrgency(ms, demoMode) {
  if (ms == null) return "normal";
  if (ms <= (demoMode ? DEMO_CRITICAL_SAFETY_MS : STD_CRITICAL_SAFETY_MS)) return "critical";
  return ms <= (demoMode ? DEMO_URGENT_SAFETY_MS : STD_URGENT_SAFETY_MS) ? "urgent" : "normal";
}
export const isClaimTimerCritical = (ms, demoMode) => ms != null && ms <= (demoMode ? 10 * MS_PER_SECOND : 3 * MS_PER_MINUTE);

export function computeLandingImpact(batches) {
  let traysRescued = 0, traysExpired = 0, traysOpen = 0, openBatch = null;
  for (const b of batches) {
    const delivered = Number(b.traysDelivered || 0), checkedIn = Number(b.traysCheckedIn || 0), total = Number(b.traysTotal || 0), avail = Number(b.traysAvailable || 0);
    traysRescued += delivered;
    if (b.expired || b.status === BATCH_STATUS.EXPIRED || b.status === BATCH_STATUS.PARTIALLY_DELIVERED) traysExpired += Math.max(0, total - delivered - checkedIn);
    else if (avail > 0) { traysOpen += avail; if (!openBatch && isPickableBatch(b)) openBatch = b; }
  }
  return { totalBatches: batches.length, traysRescued, traysExpired, traysOpen, estimatedMealsGiven: traysRescued * AVG_MEALS_PER_TRAY, estimatedMealsLost: traysExpired * AVG_MEALS_PER_TRAY, openBatch, recentBatches: batches.slice(0, 3) };
}

export function estimateEventWaste({ eventType = "wedding", guests = 300 } = {}) {
  const safeGuests = clamp(Math.round(Number(guests) || 0), 20, 2000), surplusRate = EVENT_SURPLUS_RATES[eventType] ?? EVENT_SURPLUS_RATES.wedding;
  const surplusMeals = Math.max(1, Math.round(safeGuests * surplusRate)), surplusTrays = Math.max(1, Math.ceil(surplusMeals / AVG_MEALS_PER_TRAY));
  return { surplusRate, surplusMeals, surplusTrays, co2Kg: Math.round(surplusMeals * KG_FOOD_PER_MEAL * CO2_KG_PER_KG_FOOD) };
}

export function computeDispatchStats(batches) {
  let openNow = 0, traysAvailable = 0, inTransitTrays = 0, traysRescued = 0;
  for (const b of batches) {
    if ((b.status === BATCH_STATUS.OPEN || b.status === BATCH_STATUS.PARTIALLY_CLAIMED) && !b.expired) { openNow += 1; traysAvailable += Number(b.traysAvailable || 0); }
    inTransitTrays += Number(b.traysClaimed || 0) + Number(b.traysCheckedIn || 0);
    traysRescued += Number(b.traysDelivered || 0);
  }
  return { openNow, traysAvailable, inTransitTrays, traysRescued };
}

export function hasVolunteerActiveClaim(batch, volunteerId) {
  const actor = (volunteerId || "").trim();
  return Boolean(actor && Array.isArray(batch?.claimsList) && batch.claimsList.some((c) => c.volunteerId === actor && ACTIVE_CLAIM_STATUSES.has(c.status)));
}

export function getVolunteerActiveBatches({ batches, volunteerId, sortMode, distanceMap }) {
  const filtered = batches.filter((b) => isPickableBatch(b) || hasVolunteerActiveClaim(b, volunteerId));
  return [...filtered].sort((a, b) => {
    if (sortMode === "nearest") {
      const da = distanceMap.has(a.batchId) ? distanceMap.get(a.batchId) : Infinity, db = distanceMap.has(b.batchId) ? distanceMap.get(b.batchId) : Infinity;
      return da !== db ? da - db : (b.createdAt ?? 0) - (a.createdAt ?? 0);
    }
    if (sortMode === "expiring") {
      const aAct = isExpiringCandidate(a), bAct = isExpiringCandidate(b);
      return aAct !== bAct ? (aAct ? -1 : 1) : (a.expiresAt ?? Number.MAX_SAFE_INTEGER) - (b.expiresAt ?? Number.MAX_SAFE_INTEGER);
    }
    return (b.createdAt ?? 0) - (a.createdAt ?? 0);
  });
}

export function getVolunteerPastOrders(batches, volunteerId) {
  const actor = (volunteerId || "").trim();
  if (!actor) return [];
  const orders = [];
  for (const batch of batches) {
    if (!Array.isArray(batch?.claimsList)) continue;
    for (const claim of batch.claimsList) {
      if (claim.volunteerId === actor && claim.status === CLAIM_STATUS.DELIVERED) orders.push({ batch, claim });
    }
  }
  return orders.sort((a, b) => (b.claim.deliveredAt ?? b.batch.createdAt ?? 0) - (a.claim.deliveredAt ?? a.batch.createdAt ?? 0));
}

export function getHostActiveBatches(batches) {
  return batches.filter(isPickableBatch).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
}

export function getHostClaimedItems(batches) {
  const items = [];
  for (const batch of batches) {
    if (batch?.isLegacy || !Array.isArray(batch?.claimsList)) continue;
    for (const claim of batch.claimsList) {
      if (ACTIVE_CLAIM_STATUSES.has(claim.status)) items.push({ batch, claim });
    }
  }
  return items.sort((a, b) => {
    const aPending = a.claim.status === CLAIM_STATUS.CLAIMED, bPending = b.claim.status === CLAIM_STATUS.CLAIMED;
    if (aPending !== bPending) return aPending ? -1 : 1;
    if (aPending) return (a.claim.claimExpiresAt ?? Number.MAX_SAFE_INTEGER) - (b.claim.claimExpiresAt ?? Number.MAX_SAFE_INTEGER);
    return (b.claim.checkedInAt ?? b.claim.claimedAt ?? 0) - (a.claim.checkedInAt ?? a.claim.claimedAt ?? 0);
  });
}

export function getHostPastDeliveries(batches) {
  const items = [];
  for (const batch of batches) {
    if (!Array.isArray(batch?.claimsList)) continue;
    for (const claim of batch.claimsList) {
      if (claim.status === CLAIM_STATUS.DELIVERED) items.push({ batch, claim });
    }
  }
  return items.sort((a, b) => (b.claim.deliveredAt ?? b.batch.createdAt ?? 0) - (a.claim.deliveredAt ?? a.batch.createdAt ?? 0));
}

export function getHostExpiredBatches(batches) {
  return batches
    .filter((b) => Boolean(b?.expired) || b?.status === BATCH_STATUS.EXPIRED)
    .sort((a, b) => (b.expiresAt ?? b.createdAt ?? 0) - (a.expiresAt ?? a.createdAt ?? 0));
}

export function validateHostItemRows(rows) {
  if (!Array.isArray(rows) || !rows.length) return { valid: false, totalTrays: 0, parsedItems: [], error: "Add at least one dish." };
  const parsedItems = [], seen = new Set();
  let totalTrays = 0, error = null;
  for (const row of rows) {
    const name = (row.name || "").trim(), qty = Number.parseInt(row.traysTotal, 10);
    if (!name) { error = "Every dish row needs a name."; continue; }
    if (name.length > MAX_DISH_NAME_LEN) { error = `Dish names must be ${MAX_DISH_NAME_LEN} characters or fewer.`; continue; }
    const lower = name.toLowerCase();
    if (seen.has(lower)) { error = `Duplicate dish name "${name}". Combine trays into one row.`; continue; }
    seen.add(lower);
    if (!Number.isInteger(qty) || qty < 1) { error = `Trays for "${name}" must be a whole number >= 1.`; continue; }
    totalTrays += qty; parsedItems.push({ name, traysTotal: qty });
  }
  if (!error && totalTrays > MAX_TRAYS) error = `Total trays across all dishes cannot exceed ${MAX_TRAYS}.`;
  return { valid: !error && parsedItems.length === rows.length, totalTrays, parsedItems, error };
}
