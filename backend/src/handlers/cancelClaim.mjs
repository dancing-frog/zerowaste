import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getDdb } from "../lib/clients.mjs";
import { json, errorResponse } from "../lib/response.mjs";
import { parseClaimId, parseVolunteerAction } from "../lib/request.mjs";
import {
  formatBatch,
  getBatchConsistent,
  historyEntry,
  publishBatchAlert,
} from "../lib/batches.mjs";

export const handler = async (event) => {
  const { batchId, volunteerId, data, error: inputError } =
    parseVolunteerAction(event);
  if (inputError) {
    return errorResponse(400, inputError);
  }

  const { claimId, error: claimIdError } = parseClaimId(data);
  if (claimIdError) {
    return errorResponse(400, claimIdError);
  }

  const now = Date.now();
  let currentBatch;
  try {
    currentBatch = await getBatchConsistent(batchId);
  } catch (err) {
    console.error(`Failed to read batch ${batchId} for cancel:`, err);
    return errorResponse(500, "Failed to read batch state");
  }

  if (!currentBatch) {
    return errorResponse(404, "Batch not found");
  }

  if (!currentBatch.items || typeof currentBatch.items !== "object") {
    return json(409, {
      error: "Legacy batch does not support per-claim cancellation",
    });
  }

  const claim = currentBatch.claims?.[claimId];
  if (!claim) {
    return errorResponse(404, "Claim not found");
  }

  if (claim.volunteerId !== volunteerId) {
    return json(403, {
      error: "Claim belongs to a different volunteer",
      currentStatus: claim.status,
      claimedBy: claim.volunteerId,
    });
  }

  if (currentBatch.expired === true || currentBatch.expiresAt <= now) {
    return json(409, {
      error: "Batch has expired",
      currentStatus: "EXPIRED",
      expiresAt: currentBatch.expiresAt,
    });
  }

  if (claim.status !== "CLAIMED") {
    return json(409, {
      error: `Claim cannot be cancelled from status ${claim.status}`,
      currentStatus: claim.status,
    });
  }

  const refundEntries = Object.entries(claim.items || {}).filter(
    ([, qty]) => typeof qty === "number" && qty > 0
  );
  const traysCount = Number(claim.traysCount ?? 0);
  const releasedSummary = refundEntries
    .map(([id, qty]) => `${qty}x ${currentBatch.items[id]?.name || id}`)
    .join(", ");

  const exprNames = {
    "#claims": "claims",
    "#claimId": claimId,
    "#s": "status",
    "#expired": "expired",
    "#h": "history",
  };

  const exprValues = {
    ":true": true,
    ":now": now,
    ":claimed": "CLAIMED",
    ":cancelled": "CANCELLED",
    ":volunteerId": volunteerId,
    ":nullVal": null,
    ":traysCount": traysCount,
    ":emptyList": [],
    ":historyEntry": [
      historyEntry(
        "CANCELLED",
        now,
        volunteerId,
        `${volunteerId} released ${traysCount} trays (${releasedSummary}) [${claimId}]`
      ),
    ],
  };

  const setParts = [
    "#claims.#claimId.#s = :cancelled",
    "#claims.#claimId.claimExpiresAt = :nullVal",
    "#claims.#claimId.cancelledAt = :now",
    "traysAvailable = traysAvailable + :traysCount",
    "#h = list_append(if_not_exists(#h, :emptyList), :historyEntry)",
  ];

  if (refundEntries.length > 0) {
    exprNames["#items"] = "items";
    refundEntries.forEach(([itemId, qty], idx) => {
      const nameKey = `#i${idx}`;
      const qtyKey = `:q${idx}`;
      exprNames[nameKey] = itemId;
      exprValues[qtyKey] = qty;
      setParts.push(
        `#items.${nameKey}.traysAvailable = #items.${nameKey}.traysAvailable + ${qtyKey}`
      );
    });
  }

  let updatedBatch;
  try {
    const result = await getDdb().send(
      new UpdateCommand({
        TableName: process.env.TABLE_NAME,
        Key: { batchId },
        UpdateExpression: `SET ${setParts.join(", ")}`,
        ConditionExpression:
          "attribute_exists(batchId) AND #expired <> :true AND expiresAt > :now AND attribute_exists(#claims.#claimId) AND #claims.#claimId.#s = :claimed AND #claims.#claimId.volunteerId = :volunteerId",
        ExpressionAttributeNames: exprNames,
        ExpressionAttributeValues: exprValues,
        ReturnValues: "ALL_NEW",
      })
    );
    updatedBatch = result.Attributes;
  } catch (err) {
    if (err?.name === "ConditionalCheckFailedException") {
      return json(409, {
        error: "Claim was already cancelled, released, checked in, or expired",
      });
    }
    console.error(`Failed to cancel claim ${claimId} on batch ${batchId}:`, err);
    return errorResponse(500, "Failed to cancel claim");
  }

  const releasedItems = refundEntries.map(([id, qty]) => ({
    itemId: id,
    name: updatedBatch.items?.[id]?.name || id,
    qty,
  }));
  const trayLabel = traysCount === 1 ? "tray" : "trays";

  await publishBatchAlert({
    batch: updatedBatch,
    subject: `ZeroWaste Re-Alert: ${updatedBatch.venueName} (${traysCount} ${trayLabel} released)`,
    intro:
      "A volunteer voluntarily released reserved trays early and they are available for pickup again.",
    releasedItems,
    logContext: "early cancel re-alert",
  });

  const formattedBatch = formatBatch(updatedBatch, {
    includeHostFields: false,
  });
  const updatedClaim =
    formattedBatch.claimsList.find((c) => c.claimId === claimId) ||
    updatedBatch.claims?.[claimId];

  return json(200, { batch: formattedBatch, claim: updatedClaim });
};
