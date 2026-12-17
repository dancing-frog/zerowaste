import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getDdb } from "../lib/clients.mjs";
import { json, errorResponse, stripHostFields } from "../lib/response.mjs";
import { parseVolunteerAction } from "../lib/request.mjs";
import {
  getBatchConsistent,
  historyEntry,
  publishBatchAlert,
} from "../lib/batches.mjs";

export const handler = async (event) => {
  const { batchId, volunteerId, error: inputError } =
    parseVolunteerAction(event);
  if (inputError) {
    return errorResponse(400, inputError);
  }

  const now = Date.now();
  let releasedBatch;

  try {
    const result = await getDdb().send(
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
            historyEntry(
              "CANCELLED",
              now,
              volunteerId,
              `Claim released early by ${volunteerId}`
            ),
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
  await publishBatchAlert({
    batch: releasedBatch,
    subject: `ZeroWaste Re-Alert: ${releasedBatch.venueName} available again (${traysAvailable} ${trayLabel})`,
    intro:
      "A previously claimed food rescue batch was voluntarily released early and is available for pickup again.",
    logContext: "early cancel re-alert",
  });

  return json(200, { batch: stripHostFields(releasedBatch) });
};
