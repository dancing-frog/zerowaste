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
