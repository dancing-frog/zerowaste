import crypto from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { SNSClient, PublishCommand } from "@aws-sdk/client-sns";
import { SFNClient, StartExecutionCommand } from "@aws-sdk/client-sfn";
import { json, errorResponse } from "../lib/response.mjs";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const sns = new SNSClient({});
const sfn = new SFNClient({});

function parseBody(event) {
  if (!event?.body) {
    return { error: "Request body is required" };
  }

  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;

  try {
    const parsed = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { error: "Request body must be a JSON object" };
    }
    return { data: parsed };
  } catch {
    return { error: "Request body must be valid JSON" };
  }
}

function validateInput(body) {
  const errors = [];

  if (typeof body.venueName !== "string" || body.venueName.trim().length === 0) {
    errors.push("venueName is required and must be a non-empty string");
  }

  if (
    typeof body.foodSummary !== "string" ||
    body.foodSummary.trim().length === 0
  ) {
    errors.push("foodSummary is required and must be a non-empty string");
  }

  if (body.location !== undefined && typeof body.location !== "string") {
    errors.push("location must be a string when provided");
  }

  if (
    typeof body.traysTotal !== "number" ||
    !Number.isInteger(body.traysTotal) ||
    body.traysTotal < 1
  ) {
    errors.push("traysTotal is required and must be a positive integer >= 1");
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

  if (errors.length > 0) {
    return { errors };
  }

  const demoMode = Boolean(body.demoMode ?? false);
  const safetyMinutes = body.safetyMinutes ?? 90;

  return {
    value: {
      venueName: body.venueName.trim(),
      foodSummary: body.foodSummary.trim(),
      location: (body.location ?? "").trim(),
      traysTotal: body.traysTotal,
      safetyMinutes,
      demoMode,
    },
  };
}

export const handler = async (event) => {
  const { data, error: parseError } = parseBody(event);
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

  const batch = {
    batchId: crypto.randomUUID(),
    entityType: "BATCH",
    venueName: value.venueName,
    foodSummary: value.foodSummary,
    location: value.location,
    traysTotal: value.traysTotal,
    traysAvailable: value.traysTotal,
    status: "OPEN",
    pickupCode,
    claimedBy: null,
    claimedAt: null,
    claimExpiresAt: null,
    checkedInAt: null,
    deliveredAt: null,
    demoMode: value.demoMode,
    createdAt,
    expiresAt,
    ttl,
    history: [
      {
        event: "CREATED",
        at: createdAt,
        actor: value.venueName,
        note: `Posted ${value.traysTotal} trays`,
      },
    ],
  };

  try {
    await ddb.send(
      new PutCommand({
        TableName: process.env.TABLE_NAME,
        Item: batch,
      })
    );
  } catch (err) {
    console.error("Failed to save batch to DynamoDB:", err);
    return errorResponse(500, "Failed to create batch");
  }

  const expiryWindow = value.demoMode
    ? "90 seconds (Demo Mode)"
    : `${value.safetyMinutes} minutes`;
  const trayLabel = value.traysTotal === 1 ? "tray" : "trays";
  const subject = `ZeroWaste Pickup Alert: ${value.venueName} (${value.traysTotal} ${trayLabel})`
    .replace(/[\r\n]+/g, " ")
    .slice(0, 100);

  const messageLines = [
    "New food rescue batch available for pickup.",
    "",
    `Venue: ${batch.venueName}`,
    `Location: ${batch.location || "Not specified"}`,
    `Food Summary: ${batch.foodSummary}`,
    `Trays Available: ${batch.traysTotal}`,
    `Expiry Window: ${expiryWindow}`,
    `Expires At (UTC): ${new Date(batch.expiresAt).toISOString()}`,
    `Batch ID: ${batch.batchId}`,
  ];

  try {
    await sns.send(
      new PublishCommand({
        TopicArn: process.env.ALERTS_TOPIC_ARN,
        Subject: subject,
        Message: messageLines.join("\n"),
      })
    );
  } catch (err) {
    console.error(
      `Failed to publish SNS alert for batch ${batch.batchId}:`,
      err
    );
  }

  const waitSeconds = batch.demoMode
    ? 90
    : Math.max(1, Math.ceil(value.safetyMinutes * 60));

  let expiryExecutionArn = null;
  if (process.env.EXPIRY_STATE_MACHINE_ARN) {
    try {
      const exec = await sfn.send(
        new StartExecutionCommand({
          stateMachineArn: process.env.EXPIRY_STATE_MACHINE_ARN,
          input: JSON.stringify({
            batchId: batch.batchId,
            waitSeconds,
          }),
        })
      );
      expiryExecutionArn = exec.executionArn ?? null;
    } catch (err) {
      console.error(
        `Failed to start expiry state machine for batch ${batch.batchId}:`,
        err
      );
    }
  } else {
    console.error("EXPIRY_STATE_MACHINE_ARN is not configured");
  }

  return json(201, { batch, expiryExecutionArn });
};
