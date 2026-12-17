import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { json, errorResponse, stripHostFields } from "../lib/response.mjs";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

function parseVolunteerInput(event) {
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
  const { batchId, volunteerId, error: inputError } =
    parseVolunteerInput(event);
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
          "SET #s = :delivered, deliveredAt = :now, #h = list_append(if_not_exists(#h, :emptyList), :historyEntry)",
        ConditionExpression:
          "attribute_exists(batchId) AND #s = :checkedIn AND claimedBy = :volunteerId",
        ExpressionAttributeNames: { "#s": "status", "#h": "history" },
        ExpressionAttributeValues: {
          ":checkedIn": "CHECKED_IN",
          ":delivered": "DELIVERED",
          ":volunteerId": volunteerId,
          ":now": now,
          ":emptyList": [],
          ":historyEntry": [
            {
              event: "DELIVERED",
              at: now,
              actor: volunteerId,
              note: `Delivered by ${volunteerId}`,
            },
          ],
        },
        ReturnValues: "ALL_NEW",
      })
    );

    return json(200, { batch: stripHostFields(result.Attributes) });
  } catch (err) {
    if (err?.name !== "ConditionalCheckFailedException") {
      console.error(`Failed to deliver batch ${batchId}:`, err);
      return errorResponse(500, "Failed to deliver batch");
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

      if (item.status === "CHECKED_IN" && item.claimedBy !== volunteerId) {
        return json(403, {
          error: "Only the claiming volunteer can deliver this batch",
          currentStatus: item.status,
          claimedBy: item.claimedBy,
        });
      }

      return json(409, {
        error: `Batch cannot be delivered from status ${item.status}`,
        currentStatus: item.status,
        claimedBy: item.claimedBy,
      });
    } catch (lookupErr) {
      console.error(
        `Failed to inspect batch ${batchId} after delivery conflict:`,
        lookupErr
      );
      return errorResponse(500, "Failed to verify batch state");
    }
  }
};
