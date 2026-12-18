import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getDdb } from "../lib/clients.mjs";
import { historyEntry, publishBatchAlert } from "../lib/batches.mjs";

export const handler = async (event) => {
  const { batchId, claimId, volunteerId, claimedAt, claimedItems, traysCount } =
    event || {};

  if (
    !batchId ||
    !claimId ||
    !volunteerId ||
    typeof claimedAt !== "number" ||
    !Array.isArray(claimedItems) ||
    claimedItems.length === 0 ||
    typeof traysCount !== "number" ||
    !Number.isInteger(traysCount) ||
    traysCount < 1
  ) {
    console.warn(
      "Skipping releaseIfNoShow due to invalid or legacy event payload:",
      event
    );
    return {
      released: false,
      batchId: batchId ?? null,
      claimId: claimId ?? null,
      reason: "invalid_or_legacy_input",
    };
  }

  for (const entry of claimedItems) {
    if (
      !entry ||
      typeof entry.itemId !== "string" ||
      !entry.itemId.trim() ||
      typeof entry.qty !== "number" ||
      !Number.isInteger(entry.qty) ||
      entry.qty < 1
    ) {
      console.warn("Invalid claimedItems entry in releaseIfNoShow:", event);
      return {
        released: false,
        batchId,
        claimId,
        reason: "invalid_items_input",
      };
    }
  }

  const now = Date.now();
  const exprNames = {
    "#claims": "claims",
    "#claimId": claimId,
    "#s": "status",
    "#expired": "expired",
    "#items": "items",
    "#h": "history",
  };

  const itemSummary = claimedItems
    .map((entry) => `${entry.qty}x ${entry.itemId}`)
    .join(", ");

  const exprValues = {
    ":true": true,
    ":now": now,
    ":claimed": "CLAIMED",
    ":autoReleased": "AUTO_RELEASED",
    ":volunteerId": volunteerId,
    ":claimedAt": claimedAt,
    ":nullVal": null,
    ":traysCount": traysCount,
    ":emptyList": [],
    ":historyEntry": [
      historyEntry(
        "AUTO_RELEASED_NOSHOW",
        now,
        "system",
        `Auto-released ${traysCount} trays (${itemSummary}) after check-in timeout for ${volunteerId} [${claimId}]`
      ),
    ],
  };

  const setParts = [
    "#claims.#claimId.#s = :autoReleased",
    "#claims.#claimId.claimExpiresAt = :nullVal",
    "#claims.#claimId.releasedAt = :now",
    "traysAvailable = traysAvailable + :traysCount",
    "#h = list_append(if_not_exists(#h, :emptyList), :historyEntry)",
  ];

  claimedItems.forEach((entry, idx) => {
    const nameKey = `#i${idx}`;
    const qtyKey = `:q${idx}`;
    exprNames[nameKey] = entry.itemId;
    exprValues[qtyKey] = entry.qty;
    setParts.push(
      `#items.${nameKey}.traysAvailable = #items.${nameKey}.traysAvailable + ${qtyKey}`
    );
  });

  let updatedBatch;
  try {
    const result = await getDdb().send(
      new UpdateCommand({
        TableName: process.env.TABLE_NAME,
        Key: { batchId },
        UpdateExpression: `SET ${setParts.join(", ")}`,
        ConditionExpression:
          "attribute_exists(batchId) AND #expired <> :true AND expiresAt > :now AND attribute_exists(#claims.#claimId) AND #claims.#claimId.#s = :claimed AND #claims.#claimId.volunteerId = :volunteerId AND #claims.#claimId.claimedAt = :claimedAt",
        ExpressionAttributeNames: exprNames,
        ExpressionAttributeValues: exprValues,
        ReturnValues: "ALL_NEW",
      })
    );

    updatedBatch = result.Attributes;
  } catch (err) {
    if (err?.name === "ConditionalCheckFailedException") {
      return {
        released: false,
        batchId,
        claimId,
        reason: "already_checked_in_cancelled_or_expired",
      };
    }

    console.error(
      `Failed to auto-release no-show claim ${claimId} on batch ${batchId}:`,
      err
    );
    throw err;
  }

  const releasedItems = claimedItems.map((entry) => ({
    itemId: entry.itemId,
    name: updatedBatch.items?.[entry.itemId]?.name || entry.itemId,
    qty: entry.qty,
  }));
  const trayLabel = traysCount === 1 ? "tray" : "trays";

  await publishBatchAlert({
    batch: updatedBatch,
    subject: `ZeroWaste Re-Alert: ${updatedBatch.venueName} (${traysCount} ${trayLabel} available again)`,
    intro:
      "Reserved trays were auto-released due to a check-in no-show and are available for pickup again.",
    releasedItems,
    logContext: "no-show auto-release re-alert",
  });

  return { released: true, batchId, claimId };
};
