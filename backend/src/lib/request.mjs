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
