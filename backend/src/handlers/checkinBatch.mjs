import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { json, errorResponse, stripHostFields } from "../lib/response.mjs";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

function parseCheckinInput(event) {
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

  if (typeof parsed.pickupCode !== "string") {
    return { error: "pickupCode is required and must be a 4-digit string" };
  }

  const pickupCode = parsed.pickupCode.trim();
  if (!/^\d{4}$/.test(pickupCode)) {
    return { error: "pickupCode must be a 4-digit numeric PIN" };
  }

  return { batchId, volunteerId: parsed.volunteerId.trim(), pickupCode };
}

export const handler = async (event) => {
  const { batchId, volunteerId, pickupCode, error: inputError } =
    parseCheckinInput(event);
  if (inputError) {
    return errorResponse(400, inputError);
  }

  const now = Date.now();

  try {
    const result = await ddb.send(
      new UpdateCommand({
        TableName: process.env.TABLE_NAME,
        Key: { batchId },
        UpdateExpression:
          "SET #s = :checkedIn, checkedInAt = :now, claimExpiresAt = :nullVal, #h = list_append(if_not_exists(#h, :emptyList), :historyEntry)",
        ConditionExpression:
          "attribute_exists(batchId) AND #s = :claimed AND claimedBy = :volunteerId AND pickupCode = :pickupCode AND expiresAt > :now",
        ExpressionAttributeNames: { "#s": "status", "#h": "history" },
        ExpressionAttributeValues: {
          ":claimed": "CLAIMED",
          ":checkedIn": "CHECKED_IN",
          ":volunteerId": volunteerId,
          ":pickupCode": pickupCode,
          ":now": now,
          ":nullVal": null,
          ":emptyList": [],
          ":historyEntry": [
            {
              event: "CHECKED_IN",
              at: now,
              actor: volunteerId,
              note: "Checked in at venue with pickup PIN",
            },
          ],
        },
        ReturnValues: "ALL_NEW",
      })
    );

    return json(200, { batch: stripHostFields(result.Attributes) });
  } catch (err) {
    if (err?.name !== "ConditionalCheckFailedException") {
      console.error(`Failed to check in batch ${batchId}:`, err);
      return errorResponse(500, "Failed to check in batch");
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

      if (
        item.status === "CLAIMED" &&
        item.claimedBy === volunteerId &&
        item.pickupCode !== pickupCode
      ) {
        return json(403, {
          error: "Invalid venue pickup PIN",
          currentStatus: item.status,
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
        error: `Batch cannot be checked in from status ${item.status}`,
        currentStatus: item.status,
        claimedBy: item.claimedBy,
      });
    } catch (lookupErr) {
      console.error(
        `Failed to inspect batch ${batchId} after check-in conflict:`,
        lookupErr
      );
      return errorResponse(500, "Failed to verify batch state");
    }
  }
};
