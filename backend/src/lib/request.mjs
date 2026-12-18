export function parseJsonBody(event) {
  if (!event?.body) {
    return { error: "Request body is required" };
  }

  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;

  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { error: "Request body must be valid JSON" };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { error: "Request body must be a JSON object" };
  }

  return { data: parsed };
}

export function parseBatchId(event) {
  const rawBatchId = event?.pathParameters?.batchId;
  const batchId = typeof rawBatchId === "string" ? rawBatchId.trim() : "";
  if (!batchId) {
    return { error: "batchId path parameter is required" };
  }
  return { batchId };
}

export function parseVolunteerAction(event) {
  const { batchId, error: batchError } = parseBatchId(event);
  if (batchError) {
    return { error: batchError };
  }

  const { data, error: bodyError } = parseJsonBody(event);
  if (bodyError) {
    return { error: bodyError };
  }

  if (
    typeof data.volunteerId !== "string" ||
    data.volunteerId.trim().length === 0
  ) {
    return { error: "volunteerId is required and must be a non-empty string" };
  }

  return { batchId, volunteerId: data.volunteerId.trim(), data };
}

export function parseClaimId(data) {
  if (typeof data?.claimId !== "string" || data.claimId.trim().length === 0) {
    return { error: "claimId is required and must be a non-empty string" };
  }
  return { claimId: data.claimId.trim() };
}

export function validateCoordinates(lat, lng) {
  const errors = [];

  if (typeof lat !== "number" || !Number.isFinite(lat)) {
    errors.push("lat is required and must be a finite number");
  } else if (lat < -90 || lat > 90) {
    errors.push("lat must be between -90 and 90");
  }

  if (typeof lng !== "number" || !Number.isFinite(lng)) {
    errors.push("lng is required and must be a finite number");
  } else if (lng < -180 || lng > 180) {
    errors.push("lng must be between -180 and 180");
  }

  if (errors.length > 0) {
    return { errors };
  }

  const normalizedLat = Number(lat.toFixed(6)) || 0;
  const normalizedLng = Number(lng.toFixed(6)) || 0;

  if (normalizedLat === 0 && normalizedLng === 0) {
    return { errors: ["Coordinates (0, 0) are not allowed"] };
  }

  return { lat: normalizedLat, lng: normalizedLng };
}

export function validateBatchItems(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { errors: ["items is required and must be a non-empty array"] };
  }

  if (rawItems.length > 15) {
    return { errors: ["items cannot contain more than 15 dishes"] };
  }

  const errors = [];
  const normalized = [];
  const seenNames = new Set();
  let totalTrays = 0;

  for (let idx = 0; idx < rawItems.length; idx++) {
    const entry = rawItems[idx];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      errors.push(`items[${idx}] must be an object with name and traysTotal`);
      continue;
    }

    const rawName = entry.name;
    const name = typeof rawName === "string" ? rawName.trim() : "";
    if (!name) {
      errors.push(`items[${idx}].name is required and must be a non-empty string`);
    } else if (name.length > 80) {
      errors.push(`items[${idx}].name cannot exceed 80 characters`);
    } else {
      const key = name.toLowerCase();
      if (seenNames.has(key)) {
        errors.push(`Duplicate dish name "${name}" is not allowed`);
      } else {
        seenNames.add(key);
      }
    }

    const trays = entry.traysTotal;
    if (typeof trays !== "number" || !Number.isInteger(trays) || trays < 1) {
      errors.push(
        `items[${idx}].traysTotal is required and must be a positive integer >= 1`
      );
    } else {
      totalTrays += trays;
    }

    if (name && typeof trays === "number" && Number.isInteger(trays) && trays >= 1) {
      normalized.push({ name, traysTotal: trays });
    }
  }

  if (totalTrays > 500) {
    errors.push("Total trays across all dishes cannot exceed 500");
  }

  if (errors.length > 0) {
    return { errors };
  }

  return { items: normalized, totalTrays };
}

export function validateClaimItems(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { error: "items is required and must be a non-empty array of { itemId, qty }" };
  }

  if (rawItems.length > 15) {
    return { error: "items cannot contain more than 15 entries" };
  }

  const normalized = [];
  const seenIds = new Set();
  let totalQty = 0;

  for (let idx = 0; idx < rawItems.length; idx++) {
    const entry = rawItems[idx];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return { error: `items[${idx}] must be an object with itemId and qty` };
    }

    const itemId = typeof entry.itemId === "string" ? entry.itemId.trim() : "";
    if (!itemId) {
      return { error: `items[${idx}].itemId is required and must be a non-empty string` };
    }

    if (seenIds.has(itemId)) {
      return { error: `Duplicate itemId "${itemId}" in claim request` };
    }
    seenIds.add(itemId);

    const qty = entry.qty;
    if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 1) {
      return { error: `items[${idx}].qty is required and must be a positive integer >= 1` };
    }

    totalQty += qty;
    normalized.push({ itemId, qty });
  }

  return { items: normalized, totalQty };
}
