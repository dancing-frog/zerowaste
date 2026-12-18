export const ENTITY_TYPE_BATCH = "BATCH";
export const GSI_BATCHES_BY_CREATED_AT = "BatchesByCreatedAt";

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

export const HISTORY_EVENT = Object.freeze({
  CREATED: "CREATED",
  CLAIMED: "CLAIMED",
  CANCELLED: "CANCELLED",
  CHECKED_IN: "CHECKED_IN",
  DELIVERED: "DELIVERED",
  AUTO_RELEASED_NOSHOW: "AUTO_RELEASED_NOSHOW",
  EXPIRED: "EXPIRED",
});

export const MS_PER_SECOND = 1000;
export const SECONDS_PER_MINUTE = 60;
export const MS_PER_MINUTE = SECONDS_PER_MINUTE * MS_PER_SECOND;
export const BATCH_TTL_SECONDS = 7 * 86400;
export const DEFAULT_SAFETY_MINUTES = 90;
export const DEMO_EXPIRY_SECONDS = 90;
export const DEMO_NOSHOW_SECONDS = 20;
export const STANDARD_NOSHOW_SECONDS = 900;
export const MAX_DISHES = 15;
export const MAX_DISH_NAME_LEN = 80;
export const MAX_TRAYS = 500;
export const DEFAULT_LIST_LIMIT = 50;
export const MAX_LIST_LIMIT = 100;
export const PIN_MIN = 1000;
export const PIN_MAX_EXCLUSIVE = 10000;
export const PIN_REGEX = /^\d{4}$/;
export const COORD_DECIMALS = 6;
export const MAX_EMAIL_LEN = 254;
export const SNS_MAX_SUBJECT_LEN = 100;
export const CLAIM_ID_HEX_LEN = 12;
export const EXPIRE_MAX_ATTEMPTS = 2;

const isObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isPosInt = (v) => typeof v === "number" && Number.isInteger(v) && v >= 1;
const isFiniteNum = (v) => typeof v === "number" && Number.isFinite(v);

export const json = (statusCode, payload) => ({
  statusCode,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(payload),
});

export const errorResponse = (statusCode, error, details) =>
  json(statusCode, details !== undefined ? { error, details } : { error });

export const stripHostFields = (batch) => {
  if (!batch || typeof batch !== "object") return batch;
  const { pickupCode: _pin, ...pub } = batch;
  return pub;
};

export const createHistoryEntry = ({ event, at, actor, note }) => ({ event, at, actor, note });
export const pluralizeTrays = (n) => (n === 1 ? "tray" : "trays");
export const isMultiItemBatch = (b) => isObj(b?.items);
export const isBatchExpired = (b, now) => b?.expired === true || Number(b?.expiresAt ?? 0) <= now;

export function parseJsonBody(event) {
  if (!event?.body) return { error: "Request body is required" };
  const raw = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
  try {
    const data = JSON.parse(raw);
    return isObj(data) ? { data } : { error: "Request body must be a JSON object" };
  } catch {
    return { error: "Request body must be valid JSON" };
  }
}

export function parseVolunteerAction(event) {
  const batchId = typeof event?.pathParameters?.batchId === "string" ? event.pathParameters.batchId.trim() : "";
  if (!batchId) return { error: "batchId path parameter is required" };
  const { data, error } = parseJsonBody(event);
  if (error) return { error };
  const volunteerId = typeof data.volunteerId === "string" ? data.volunteerId.trim() : "";
  if (!volunteerId) return { error: "volunteerId is required and must be a non-empty string" };
  return { batchId, volunteerId, data };
}

export function parseClaimAction(event) {
  const parsed = parseVolunteerAction(event);
  if (parsed.error) return parsed;
  const claimId = typeof parsed.data.claimId === "string" ? parsed.data.claimId.trim() : "";
  return claimId ? { ...parsed, claimId } : { error: "claimId is required and must be a non-empty string" };
}

export function parsePickupCode(raw) {
  if (typeof raw !== "string") return { error: "pickupCode is required and must be a 4-digit string" };
  const pickupCode = raw.trim();
  return PIN_REGEX.test(pickupCode) ? { pickupCode } : { error: "pickupCode must be a 4-digit numeric PIN" };
}

export function validateCoordinates(lat, lng) {
  const errors = [];
  if (!isFiniteNum(lat)) errors.push("lat is required and must be a finite number");
  else if (lat < -90 || lat > 90) errors.push("lat must be between -90 and 90");
  if (!isFiniteNum(lng)) errors.push("lng is required and must be a finite number");
  else if (lng < -180 || lng > 180) errors.push("lng must be between -180 and 180");
  if (errors.length) return { errors };
  const nLat = Number(lat.toFixed(COORD_DECIMALS)) || 0;
  const nLng = Number(lng.toFixed(COORD_DECIMALS)) || 0;
  return nLat === 0 && nLng === 0 ? { errors: ["Coordinates (0, 0) are not allowed"] } : { lat: nLat, lng: nLng };
}

export function validateBatchItems(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return { errors: ["items is required and must be a non-empty array"] };
  if (raw.length > MAX_DISHES) return { errors: [`items cannot contain more than ${MAX_DISHES} dishes`] };

  const errors = [];
  const items = [];
  const seen = new Set();
  let totalTrays = 0;

  raw.forEach((entry, i) => {
    if (!isObj(entry)) return errors.push(`items[${i}] must be an object with name and traysTotal`);
    const name = typeof entry.name === "string" ? entry.name.trim() : "";
    const lower = name.toLowerCase();
    let ok = true;
    if (!name) { errors.push(`items[${i}].name is required and must be a non-empty string`); ok = false; }
    else if (name.length > MAX_DISH_NAME_LEN) { errors.push(`items[${i}].name cannot exceed ${MAX_DISH_NAME_LEN} characters`); ok = false; }
    else if (seen.has(lower)) { errors.push(`Duplicate dish name "${name}" is not allowed`); ok = false; }
    else seen.add(lower);

    if (!isPosInt(entry.traysTotal)) { errors.push(`items[${i}].traysTotal is required and must be a positive integer >= 1`); ok = false; }
    else totalTrays += entry.traysTotal;

    if (ok) items.push({ name, traysTotal: entry.traysTotal });
  });

  if (totalTrays > MAX_TRAYS) errors.push(`Total trays across all dishes cannot exceed ${MAX_TRAYS}`);
  return errors.length ? { errors } : { items, totalTrays };
}

export function validateClaimItems(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return { error: "items is required and must be a non-empty array of { itemId, qty }" };
  if (raw.length > MAX_DISHES) return { error: `items cannot contain more than ${MAX_DISHES} entries` };

  const items = [];
  const seen = new Set();
  let totalQty = 0;

  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!isObj(entry)) return { error: `items[${i}] must be an object with itemId and qty` };
    const itemId = typeof entry.itemId === "string" ? entry.itemId.trim() : "";
    if (!itemId) return { error: `items[${i}].itemId is required and must be a non-empty string` };
    if (seen.has(itemId)) return { error: `Duplicate itemId "${itemId}" in claim request` };
    if (!isPosInt(entry.qty)) return { error: `items[${i}].qty is required and must be a positive integer >= 1` };
    seen.add(itemId);
    totalQty += entry.qty;
    items.push({ itemId, qty: entry.qty });
  }
  return { items, totalQty };
}

export const buildMapsDirectionsUrl = (lat, lng) =>
  isFiniteNum(lat) && isFiniteNum(lng)
    ? `https://www.google.com/maps/dir/?api=1&destination=${lat}%2C${lng}`
    : null;

export const buildFoodSummary = (items) =>
  Array.isArray(items) && items.length ? items.map((it) => `${it.traysTotal}x ${it.name}`).join(", ") : "";

export function orderBatchItemIds(itemsMap, itemOrder) {
  const keys = Object.keys(itemsMap);
  if (!Array.isArray(itemOrder)) return keys;
  return [...itemOrder.filter((id) => Boolean(itemsMap[id])), ...keys.filter((id) => !itemOrder.includes(id))];
}

export function deriveBatchStatus({ traysTotal, traysAvailable, expired, traysDelivered, hasClaimed, hasCheckedIn }) {
  if (traysDelivered === traysTotal && traysTotal > 0) return BATCH_STATUS.DELIVERED;
  if (expired) return hasCheckedIn ? BATCH_STATUS.CHECKED_IN : traysDelivered > 0 ? BATCH_STATUS.PARTIALLY_DELIVERED : BATCH_STATUS.EXPIRED;
  if (traysAvailable === traysTotal) return BATCH_STATUS.OPEN;
  if (traysAvailable > 0) return BATCH_STATUS.PARTIALLY_CLAIMED;
  return hasClaimed ? BATCH_STATUS.CLAIMED : hasCheckedIn ? BATCH_STATUS.CHECKED_IN : BATCH_STATUS.DELIVERED;
}

export function formatBatch(raw, { includeHostFields = false } = {}) {
  if (!raw || typeof raw !== "object") return raw;
  const base = includeHostFields ? { ...raw } : stripHostFields(raw);
  if (!isMultiItemBatch(raw)) {
    const total = Number(raw.traysTotal ?? 0);
    return {
      ...base,
      isLegacy: true,
      itemsList: [{ itemId: "legacy", name: raw.foodSummary || "Surplus Food", traysTotal: total, traysAvailable: Number(raw.traysAvailable ?? 0) }],
      claimsList: [],
      traysDelivered: raw.status === BATCH_STATUS.DELIVERED ? total : 0,
      traysCheckedIn: raw.status === BATCH_STATUS.CHECKED_IN ? total : 0,
      traysClaimed: raw.status === BATCH_STATUS.CLAIMED ? total : 0,
    };
  }

  const itemOrder = orderBatchItemIds(raw.items, raw.itemOrder);
  const claims = isObj(raw.claims) ? raw.claims : {};
  const claimsList = Object.values(claims)
    .sort((a, b) => (a.claimedAt ?? 0) - (b.claimedAt ?? 0))
    .map((claim) => {
      const cItems = isObj(claim.items) ? claim.items : {};
      const ids = [...itemOrder, ...Object.keys(cItems).filter((id) => !itemOrder.includes(id))];
      const itemBreakdown = ids
        .filter((id) => typeof cItems[id] === "number" && cItems[id] > 0)
        .map((id) => ({ itemId: id, name: raw.items[id]?.name || id, qty: cItems[id] }));
      return { ...claim, itemBreakdown };
    });

  let traysDelivered = 0;
  let traysCheckedIn = 0;
  let traysClaimed = 0;
  let hasClaimed = false;
  let hasCheckedIn = false;
  for (const c of claimsList) {
    const n = Number(c.traysCount ?? 0);
    if (c.status === CLAIM_STATUS.DELIVERED) traysDelivered += n;
    else if (c.status === CLAIM_STATUS.CHECKED_IN) { traysCheckedIn += n; hasCheckedIn = true; }
    else if (c.status === CLAIM_STATUS.CLAIMED) { traysClaimed += n; hasClaimed = true; }
  }

  const expired = raw.expired === true;
  const status = deriveBatchStatus({
    traysTotal: Number(raw.traysTotal ?? 0),
    traysAvailable: Number(raw.traysAvailable ?? 0),
    expired,
    traysDelivered,
    hasClaimed,
    hasCheckedIn,
  });

  return {
    ...base,
    isLegacy: false,
    expired,
    items: raw.items,
    itemOrder,
    itemsList: itemOrder.map((id) => raw.items[id]),
    claims,
    claimsList,
    traysDelivered,
    traysCheckedIn,
    traysClaimed,
    status,
  };
}

export function formatVolunteerClaimPayload(rawBatch, claimId) {
  const batch = formatBatch(rawBatch, { includeHostFields: false });
  const claim = batch?.claimsList?.find((c) => c.claimId === claimId) ?? batch?.claims?.[claimId] ?? null;
  return { batch, claim };
}

export function buildAlertDishLines(batch, releasedItems) {
  if (Array.isArray(releasedItems) && releasedItems.length) {
    return ["Released Dishes:", ...releasedItems.map((it) => `- ${it.name}: ${it.qty} ${pluralizeTrays(it.qty)}`)];
  }
  if (isMultiItemBatch(batch)) {
    const ids = orderBatchItemIds(batch.items, batch.itemOrder);
    if (ids.length) {
      return ["Available Dishes:", ...ids.map((id) => {
        const d = batch.items[id];
        const q = d.traysAvailable ?? d.traysTotal;
        return `- ${d.name}: ${q} ${pluralizeTrays(q)}`;
      })];
    }
  }
  return batch.foodSummary ? [`Food Summary: ${batch.foodSummary}`] : [];
}

export function buildClaimRefundUpdateParams({
  tableName,
  batchId,
  claimId,
  volunteerId,
  claimedAt,
  refundItems,
  traysCount,
  nextStatus,
  timestampField,
  historyEntry,
  now,
}) {
  const names = { "#claims": "claims", "#claimId": claimId, "#s": "status", "#expired": "expired", "#h": "history" };
  const values = {
    ":true": true,
    ":now": now,
    ":claimed": CLAIM_STATUS.CLAIMED,
    ":nextStatus": nextStatus,
    ":volunteerId": volunteerId,
    ":nullVal": null,
    ":traysCount": traysCount,
    ":emptyList": [],
    ":historyEntry": [historyEntry],
  };
  const sets = [
    "#claims.#claimId.#s = :nextStatus",
    "#claims.#claimId.claimExpiresAt = :nullVal",
    `#claims.#claimId.${timestampField} = :now`,
    "traysAvailable = traysAvailable + :traysCount",
    "#h = list_append(if_not_exists(#h, :emptyList), :historyEntry)",
  ];
  const conds = [
    "attribute_exists(batchId)",
    "#expired <> :true",
    "expiresAt > :now",
    "attribute_exists(#claims.#claimId)",
    "#claims.#claimId.#s = :claimed",
    "#claims.#claimId.volunteerId = :volunteerId",
  ];
  if (claimedAt !== undefined) {
    values[":claimedAt"] = claimedAt;
    conds.push("#claims.#claimId.claimedAt = :claimedAt");
  }
  if (refundItems.length) {
    names["#items"] = "items";
    refundItems.forEach(({ itemId, qty }, i) => {
      names[`#i${i}`] = itemId;
      values[`:q${i}`] = qty;
      sets.push(`#items.#i${i}.traysAvailable = #items.#i${i}.traysAvailable + :q${i}`);
    });
  }
  return {
    TableName: tableName,
    Key: { batchId },
    UpdateExpression: `SET ${sets.join(", ")}`,
    ConditionExpression: conds.join(" AND "),
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
    ReturnValues: "ALL_NEW",
  };
}
