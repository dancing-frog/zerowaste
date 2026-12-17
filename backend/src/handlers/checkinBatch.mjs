import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getDdb } from "../lib/clients.mjs";
import { json, errorResponse, stripHostFields } from "../lib/response.mjs";
import { parseVolunteerAction } from "../lib/request.mjs";
import { getBatchConsistent, historyEntry } from "../lib/batches.mjs";

export const handler = async (event) => {
  const { batchId, volunteerId, data, error: inputError } =
    parseVolunteerAction(event);
  if (inputError) {
    return errorResponse(400, inputError);
  }

  if (typeof data.pickupCode !== "string") {
    return errorResponse(
      400,
      "pickupCode is required and must be a 4-digit string"
    );
  }

  const pickupCode = data.pickupCode.trim();
  if (!/^\d{4}$/.test(pickupCode)) {
    return errorResponse(400, "pickupCode must be a 4-digit numeric PIN");
  }

  const now = Date.now();

  try {
    const result = await getDdb().send(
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
            historyEntry(
              "CHECKED_IN",
              now,
              volunteerId,
              "Checked in at venue with pickup PIN"
            ),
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
      const item = await getBatchConsistent(batchId);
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
