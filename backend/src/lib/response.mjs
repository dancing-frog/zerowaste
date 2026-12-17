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
