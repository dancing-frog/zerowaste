import crypto from "node:crypto";
import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { StartExecutionCommand } from "@aws-sdk/client-sfn";
import { getDdb, getSfn } from "../lib/clients.mjs";
import { json, errorResponse } from "../lib/response.mjs";
import {
  parseJsonBody,
  validateBatchItems,
  validateCoordinates,
} from "../lib/request.mjs";
import {
  buildFoodSummary,
  formatBatch,
  historyEntry,
  publishBatchAlert,
} from "../lib/batches.mjs";

function validateInput(body) {
  const errors = [];

  if (typeof body.venueName !== "string" || body.venueName.trim().length === 0) {
    errors.push("venueName is required and must be a non-empty string");
  }

  if (body.foodSummary !== undefined && typeof body.foodSummary !== "string") {
    errors.push("foodSummary must be a string when provided");
  }

  if (body.location !== undefined && typeof body.location !== "string") {
    errors.push("location must be a string when provided");
  }

  if (
    body.safetyMinutes !== undefined &&
    (typeof body.safetyMinutes !== "number" ||
      !Number.isFinite(body.safetyMinutes) ||
      body.safetyMinutes <= 0)
  ) {
    errors.push("safetyMinutes must be a positive number when provided");
  }

  if (body.demoMode !== undefined && typeof body.demoMode !== "boolean") {
    errors.push("demoMode must be a boolean when provided");
  }

  const itemsResult = validateBatchItems(body.items);
  if (itemsResult.errors) {
    errors.push(...itemsResult.errors);
  }

  const coords = validateCoordinates(body.lat, body.lng);
  if (coords.errors) {
    errors.push(...coords.errors);
  }

  if (errors.length > 0) {
    return { errors };
  }

  const customSummary =
    typeof body.foodSummary === "string" ? body.foodSummary.trim() : "";

  return {
    value: {
      venueName: body.venueName.trim(),
      foodSummary: customSummary || buildFoodSummary(itemsResult.items),
      location: (body.location ?? "").trim(),
      lat: coords.lat,
      lng: coords.lng,
      items: itemsResult.items,
      traysTotal: itemsResult.totalTrays,
      safetyMinutes: body.safetyMinutes ?? 90,
      demoMode: Boolean(body.demoMode ?? false),
    },
  };
}

export const handler = async (event) => {
  const { data, error: parseError } = parseJsonBody(event);
  if (parseError) {
    return errorResponse(400, parseError);
  }

  const { value, errors } = validateInput(data);
  if (errors) {
    return errorResponse(400, "Invalid batch payload", errors);
  }

  const createdAt = Date.now();
  const expiresAt = value.demoMode
    ? createdAt + 90 * 1000
    : createdAt + value.safetyMinutes * 60 * 1000;
  const pickupCode = crypto.randomInt(1000, 10000).toString();
  const ttl = Math.floor(createdAt / 1000) + 7 * 24 * 60 * 60;

  const itemsMap = {};
  const itemOrder = [];
  value.items.forEach((dish, idx) => {
    const itemId = `item_${idx + 1}`;
    itemOrder.push(itemId);
    itemsMap[itemId] = {
      itemId,
      name: dish.name,
      traysTotal: dish.traysTotal,
      traysAvailable: dish.traysTotal,
    };
  });

  const item = {
    batchId: crypto.randomUUID(),
    entityType: "BATCH",
    venueName: value.venueName,
    foodSummary: value.foodSummary,
    location: value.location,
    lat: value.lat,
    lng: value.lng,
    items: itemsMap,
    itemOrder,
    traysTotal: value.traysTotal,
    traysAvailable: value.traysTotal,
    status: "OPEN",
    expired: false,
    pickupCode,
    claims: {},
    demoMode: value.demoMode,
    createdAt,
    expiresAt,
    ttl,
    history: [
      historyEntry(
        "CREATED",
        createdAt,
        value.venueName,
        `Posted ${value.traysTotal} trays (${value.foodSummary})`
      ),
    ],
  };

  try {
    await getDdb().send(
      new PutCommand({
        TableName: process.env.TABLE_NAME,
        Item: item,
      })
    );
  } catch (err) {
    console.error("Failed to save batch to DynamoDB:", err);
    return errorResponse(500, "Failed to create batch");
  }

  const trayLabel = value.traysTotal === 1 ? "tray" : "trays";
  await publishBatchAlert({
    batch: item,
    subject: `ZeroWaste Pickup Alert: ${value.venueName} (${value.traysTotal} ${trayLabel})`,
    intro: "New food rescue batch available for pickup.",
    expiryWindow: value.demoMode
      ? "90 seconds (Demo Mode)"
      : `${value.safetyMinutes} minutes`,
    logContext: "new batch",
  });

  const waitSeconds = item.demoMode
    ? 90
    : Math.max(1, Math.ceil(value.safetyMinutes * 60));

  let expiryExecutionArn = null;
  if (process.env.EXPIRY_STATE_MACHINE_ARN) {
    try {
      const exec = await getSfn().send(
        new StartExecutionCommand({
          stateMachineArn: process.env.EXPIRY_STATE_MACHINE_ARN,
          input: JSON.stringify({
            batchId: item.batchId,
            waitSeconds,
          }),
        })
      );
      expiryExecutionArn = exec.executionArn ?? null;
    } catch (err) {
      console.error(
        `Failed to start expiry state machine for batch ${item.batchId}:`,
        err
      );
    }
  } else {
    console.error("EXPIRY_STATE_MACHINE_ARN is not configured");
  }

  return json(201, {
    batch: formatBatch(item, { includeHostFields: true }),
    expiryExecutionArn,
  });
};
