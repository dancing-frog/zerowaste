import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getDdb } from "../lib/clients.mjs";
import { json, errorResponse, stripHostFields } from "../lib/response.mjs";
import { parseVolunteerAction } from "../lib/request.mjs";
import { getBatchConsistent, historyEntry } from "../lib/batches.mjs";

export const handler = async (event) => {
  const { batchId, volunteerId, error: inputError } =
    parseVolunteerAction(event);
  if (inputError) {
    return errorResponse(400, inputError);
  }

  const now = Date.now();

  try {
    const result = await getDdb().send(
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
            historyEntry(
              "DELIVERED",
              now,
              volunteerId,
              `Delivered by ${volunteerId}`
            ),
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
      const item = await getBatchConsistent(batchId);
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
