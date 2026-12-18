import crypto from "node:crypto";
import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { getDdb, publishBatchAlert, startWorkflow } from "../lib/aws.mjs";
import {
  BATCH_STATUS,
  BATCH_TTL_SECONDS,
  buildFoodSummary,
  createHistoryEntry,
  DEFAULT_SAFETY_MINUTES,
  DEMO_EXPIRY_SECONDS,
  ENTITY_TYPE_BATCH,
  errorResponse,
  formatBatch,
  HISTORY_EVENT,
  json,
  MS_PER_MINUTE,
  MS_PER_SECOND,
  parseJsonBody,
  PIN_MAX_EXCLUSIVE,
  PIN_MIN,
  pluralizeTrays,
  SECONDS_PER_MINUTE,
  validateBatchItems,
  validateCoordinates,
} from "../lib/domain.mjs";

function validatePayload(body) {
  const errors = [];
  if (typeof body.venueName !== "string" || !body.venueName.trim()) errors.push("venueName is required and must be a non-empty string");
  if (body.foodSummary !== undefined && typeof body.foodSummary !== "string") errors.push("foodSummary must be a string when provided");
  if (body.location !== undefined && typeof body.location !== "string") errors.push("location must be a string when provided");
  if (body.safetyMinutes !== undefined && (typeof body.safetyMinutes !== "number" || !Number.isFinite(body.safetyMinutes) || body.safetyMinutes <= 0)) {
    errors.push("safetyMinutes must be a positive number when provided");
  }
  if (body.demoMode !== undefined && typeof body.demoMode !== "boolean") errors.push("demoMode must be a boolean when provided");

  const itemsRes = validateBatchItems(body.items);
  if (itemsRes.errors) errors.push(...itemsRes.errors);
  const coords = validateCoordinates(body.lat, body.lng);
  if (coords.errors) errors.push(...coords.errors);
  if (errors.length) return { errors };

  const customSummary = typeof body.foodSummary === "string" ? body.foodSummary.trim() : "";
  return {
    value: {
      venueName: body.venueName.trim(),
      foodSummary: customSummary || buildFoodSummary(itemsRes.items),
      location: (body.location ?? "").trim(),
      lat: coords.lat,
      lng: coords.lng,
      items: itemsRes.items,
      traysTotal: itemsRes.totalTrays,
      safetyMinutes: body.safetyMinutes ?? DEFAULT_SAFETY_MINUTES,
      demoMode: Boolean(body.demoMode ?? false),
    },
  };
}

export const handler = async (event) => {
  const { data, error } = parseJsonBody(event);
  if (error) return errorResponse(400, error);
  const { value, errors } = validatePayload(data);
  if (errors) return errorResponse(400, "Invalid batch payload", errors);

  const createdAt = Date.now();
  const itemOrder = value.items.map((_, i) => `item_${i + 1}`);
  const items = Object.fromEntries(
    value.items.map((d, i) => [itemOrder[i], { itemId: itemOrder[i], name: d.name, traysTotal: d.traysTotal, traysAvailable: d.traysTotal }])
  );
  const batch = {
    batchId: crypto.randomUUID(),
    entityType: ENTITY_TYPE_BATCH,
    venueName: value.venueName,
    foodSummary: value.foodSummary,
    location: value.location,
    lat: value.lat,
    lng: value.lng,
    items,
    itemOrder,
    traysTotal: value.traysTotal,
    traysAvailable: value.traysTotal,
    status: BATCH_STATUS.OPEN,
    expired: false,
    pickupCode: crypto.randomInt(PIN_MIN, PIN_MAX_EXCLUSIVE).toString(),
    claims: {},
    demoMode: value.demoMode,
    createdAt,
    expiresAt: value.demoMode ? createdAt + DEMO_EXPIRY_SECONDS * MS_PER_SECOND : createdAt + value.safetyMinutes * MS_PER_MINUTE,
    ttl: Math.floor(createdAt / MS_PER_SECOND) + BATCH_TTL_SECONDS,
    history: [createHistoryEntry({ event: HISTORY_EVENT.CREATED, at: createdAt, actor: value.venueName, note: `Posted ${value.traysTotal} trays (${value.foodSummary})` })],
  };

  try {
    await getDdb().send(new PutCommand({ TableName: process.env.TABLE_NAME, Item: batch }));
  } catch (err) {
    console.error("Failed to save batch to DynamoDB:", err);
    return errorResponse(500, "Failed to create batch");
  }

  await publishBatchAlert({
    batch,
    subject: `ZeroWaste Pickup Alert: ${value.venueName} (${value.traysTotal} ${pluralizeTrays(value.traysTotal)})`,
    intro: "New food rescue batch available for pickup.",
    expiryWindow: value.demoMode ? `${DEMO_EXPIRY_SECONDS} seconds (Demo Mode)` : `${value.safetyMinutes} minutes`,
    logContext: "new batch",
  });

  const waitSeconds = batch.demoMode ? DEMO_EXPIRY_SECONDS : Math.max(1, Math.ceil(value.safetyMinutes * SECONDS_PER_MINUTE));
  const expiryExecutionArn = await startWorkflow(process.env.EXPIRY_STATE_MACHINE_ARN, { batchId: batch.batchId, waitSeconds }, `expiry:${batch.batchId}`);

  return json(201, { batch: formatBatch(batch, { includeHostFields: true }), expiryExecutionArn });
};
