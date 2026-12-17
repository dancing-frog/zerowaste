import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { SNSClient, PublishCommand } from "@aws-sdk/client-sns";
import { json, errorResponse, stripHostFields } from "../lib/response.mjs";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const sns = new SNSClient({});

function parseCancelInput(event) {
  const rawBatchId = event?.pathParameters?.batchId;
  const batchId = typeof rawBatchId === "string" ? rawBatchId.trim() : "";
  if (!batchId) {
    return { error: "batchId path parameter is required" };
  }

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

  if (
    typeof parsed.volunteerId !== "string" ||
    parsed.volunteerId.trim().length === 0
  ) {
    return { error: "volunteerId is required and must be a non-empty string" };
  }

  return { batchId, volunteerId: parsed.volunteerId.trim() };
}

export const handler = async (event) => {
  const { batchId, volunteerId, error: inputError } = parseCancelInput(event);
  if (inputError) {
    return errorResponse(400, inputError);
  }

  const now = Date.now();
  let releasedBatch;

  try {
    const result = await ddb.send(
      new UpdateCommand({
        TableName: process.env.TABLE_NAME,
        Key: { batchId },
        UpdateExpression:
          "SET #s = :open, claimedBy = :nullVal, claimedAt = :nullVal, claimExpiresAt = :nullVal, traysAvailable = traysTotal, #h = list_append(if_not_exists(#h, :emptyList), :historyEntry)",
        ConditionExpression:
          "attribute_exists(batchId) AND #s = :claimed AND claimedBy = :volunteerId AND expiresAt > :now",
        ExpressionAttributeNames: { "#s": "status", "#h": "history" },
        ExpressionAttributeValues: {
          ":open": "OPEN",
          ":claimed": "CLAIMED",
          ":volunteerId": volunteerId,
          ":nullVal": null,
          ":now": now,
          ":emptyList": [],
          ":historyEntry": [
            {
              event: "CANCELLED",
              at: now,
              actor: volunteerId,
              note: `Claim released early by ${volunteerId}`,
            },
          ],
        },
        ReturnValues: "ALL_NEW",
      })
    );

    releasedBatch = result.Attributes;
  } catch (err) {
    if (err?.name !== "ConditionalCheckFailedException") {
      console.error(`Failed to cancel claim on batch ${batchId}:`, err);
      return errorResponse(500, "Failed to cancel claim");
    }

    try {
      const { Item: item } = await ddb.send(
        new GetCommand({
          TableName: process.env.TABLE_NAME,
          Key: { batchId },
          ConsistentRead: true,
        })
      );

      if (!item) {
        return errorResponse(404, "Batch not found");
      }

      if (item.status === "CLAIMED" && item.claimedBy !== volunteerId) {
        return json(403, {
          error: "Batch is claimed by a different volunteer",
          currentStatus: item.status,
          claimedBy: item.claimedBy,
        });
      }

      if (item.expiresAt <= now || item.status === "EXPIRED") {
        return json(409, {
          error: "Batch has expired",
          currentStatus: item.status,
          expiresAt: item.expiresAt,
        });
      }

      return json(409, {
        error: `Batch claim cannot be cancelled from status ${item.status}`,
        currentStatus: item.status,
        claimedBy: item.claimedBy,
      });
    } catch (lookupErr) {
      console.error(
        `Failed to inspect batch ${batchId} after cancel conflict:`,
        lookupErr
      );
      return errorResponse(500, "Failed to verify batch state");
    }
  }

  const traysAvailable = releasedBatch.traysAvailable ?? releasedBatch.traysTotal;
  const trayLabel = traysAvailable === 1 ? "tray" : "trays";
  const subject = `ZeroWaste Re-Alert: ${releasedBatch.venueName} available again (${traysAvailable} ${trayLabel})`
    .replace(/[\r\n]+/g, " ")
    .slice(0, 100);

  const messageLines = [
    "A previously claimed food rescue batch was voluntarily released early and is available for pickup again.",
    "",
    `Venue: ${releasedBatch.venueName}`,
    `Location: ${releasedBatch.location || "Not specified"}`,
    `Food Summary: ${releasedBatch.foodSummary}`,
    `Trays Available: ${traysAvailable}`,
    `Expires At (UTC): ${new Date(releasedBatch.expiresAt).toISOString()}`,
    `Batch ID: ${batchId}`,
  ];

  try {
    await sns.send(
      new PublishCommand({
        TopicArn: process.env.ALERTS_TOPIC_ARN,
        Subject: subject,
        Message: messageLines.join("\n"),
      })
    );
  } catch (snsErr) {
    console.error(
      `Failed to publish SNS re-alert for cancelled batch ${batchId}:`,
      snsErr
    );
  }

  return json(200, { batch: stripHostFields(releasedBatch) });
};
