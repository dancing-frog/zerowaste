export function json(statusCode, payload) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  };
}

export function errorResponse(statusCode, message, details) {
  const payload =
    details !== undefined ? { error: message, details } : { error: message };
  return json(statusCode, payload);
}

export function stripHostFields(batch) {
  if (!batch || typeof batch !== "object") {
    return batch;
  }
  const { pickupCode: _pickupCode, ...publicBatch } = batch;
  return publicBatch;
}
