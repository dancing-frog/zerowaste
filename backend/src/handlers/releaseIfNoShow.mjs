import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getDdb, publishBatchAlert } from "../lib/aws.mjs";
import {
  buildClaimRefundUpdateParams,
  CLAIM_STATUS,
  createHistoryEntry,
  HISTORY_EVENT,
  pluralizeTrays,
} from "../lib/domain.mjs";

export const handler = async (event) => {
  const { batchId, claimId, volunteerId, claimedAt, claimedItems, traysCount } = event || {};
  const headerOk =
    Boolean(batchId && claimId && volunteerId) &&
    typeof claimedAt === "number" &&
    Array.isArray(claimedItems) &&
    claimedItems.length > 0 &&
    Number.isInteger(traysCount) &&
    traysCount >= 1;
  if (!headerOk) {
    console.warn("Skipping releaseIfNoShow due to invalid event payload:", event);
    return { released: false, batchId: batchId ?? null, claimId: claimId ?? null, reason: "invalid_or_legacy_input" };
  }
  if (!claimedItems.every((e) => e && typeof e.itemId === "string" && e.itemId.trim() && Number.isInteger(e.qty) && e.qty >= 1)) {
    console.warn("Invalid claimedItems entry in releaseIfNoShow:", event);
    return { released: false, batchId, claimId, reason: "invalid_items_input" };
  }

  const now = Date.now();
  const summary = claimedItems.map((e) => `${e.qty}x ${e.itemId}`).join(", ");
  let updated;
  try {
    updated = (
      await getDdb().send(
        new UpdateCommand(
          buildClaimRefundUpdateParams({
            tableName: process.env.TABLE_NAME,
            batchId,
            claimId,
            volunteerId,
            claimedAt,
            refundItems: claimedItems,
            traysCount,
            nextStatus: CLAIM_STATUS.AUTO_RELEASED,
            timestampField: "releasedAt",
            historyEntry: createHistoryEntry({
              event: HISTORY_EVENT.AUTO_RELEASED_NOSHOW,
              at: now,
              actor: "system",
              note: `Auto-released ${traysCount} trays (${summary}) after check-in timeout for ${volunteerId} [${claimId}]`,
            }),
            now,
          })
        )
      )
    ).Attributes;
  } catch (err) {
    if (err?.name === "ConditionalCheckFailedException") {
      return { released: false, batchId, claimId, reason: "already_checked_in_cancelled_or_expired" };
    }
    console.error(`Failed to auto-release no-show claim ${claimId} on batch ${batchId}:`, err);
    throw err;
  }

  await publishBatchAlert({
    batch: updated,
    subject: `ZeroWaste Re-Alert: ${updated.venueName} (${traysCount} ${pluralizeTrays(traysCount)} available again)`,
    intro: "Reserved trays were auto-released due to a check-in no-show and are available for pickup again.",
    releasedItems: claimedItems.map((e) => ({ itemId: e.itemId, name: updated.items?.[e.itemId]?.name || e.itemId, qty: e.qty })),
    logContext: "no-show auto-release re-alert",
  });

  return { released: true, batchId, claimId };
};
