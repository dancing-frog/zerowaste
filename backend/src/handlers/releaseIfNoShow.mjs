import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getDdb } from "../lib/clients.mjs";
import { historyEntry, publishBatchAlert } from "../lib/batches.mjs";

export const handler = async (event) => {
  const { batchId, volunteerId, claimedAt, traysTotal } = event || {};

  if (
    !batchId ||
    !volunteerId ||
    typeof claimedAt !== "number" ||
    typeof traysTotal !== "number"
  ) {
    console.error("Invalid releaseIfNoShow event payload:", event);
    return {
      released: false,
      batchId: batchId ?? null,
      reason: "invalid_input",
    };
  }

  const now = Date.now();
  let releasedBatch;

  try {
    const result = await getDdb().send(
      new UpdateCommand({
        TableName: process.env.TABLE_NAME,
        Key: { batchId },
        UpdateExpression:
          "SET #s = :open, claimedBy = :nullVal, claimedAt = :nullVal, claimExpiresAt = :nullVal, traysAvailable = :traysTotal, #h = list_append(if_not_exists(#h, :emptyList), :historyEntry)",
        ConditionExpression:
          "attribute_exists(batchId) AND #s = :claimed AND claimedBy = :volunteerId AND claimedAt = :claimedAt AND expiresAt > :now",
        ExpressionAttributeNames: { "#s": "status", "#h": "history" },
        ExpressionAttributeValues: {
          ":open": "OPEN",
          ":claimed": "CLAIMED",
          ":volunteerId": volunteerId,
          ":claimedAt": claimedAt,
          ":traysTotal": traysTotal,
          ":nullVal": null,
          ":now": now,
          ":emptyList": [],
          ":historyEntry": [
            historyEntry(
              "AUTO_RELEASED_NOSHOW",
              now,
              "system",
              `Auto-released after check-in timeout for ${volunteerId}`
            ),
          ],
        },
        ReturnValues: "ALL_NEW",
      })
    );

    releasedBatch = result.Attributes;
  } catch (err) {
    if (err?.name === "ConditionalCheckFailedException") {
      return {
        released: false,
        batchId,
        reason: "already_checked_in_or_changed",
      };
    }

    console.error(`Failed to release no-show batch ${batchId}:`, err);
    throw err;
  }

  const traysAvailable = releasedBatch.traysAvailable ?? traysTotal;
  const trayLabel = traysAvailable === 1 ? "tray" : "trays";
  await publishBatchAlert({
    batch: releasedBatch,
    subject: `ZeroWaste Re-Alert: ${releasedBatch.venueName} available again (${traysAvailable} ${trayLabel})`,
    intro:
      "A previously claimed food rescue batch was auto-released due to a check-in no-show and is available for pickup again.",
    logContext: "no-show auto-release re-alert",
  });

  return { released: true, batchId };
};
